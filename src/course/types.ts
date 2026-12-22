/**
 * Domain model of the course view. It is independent of the generated
 * protobuf messages, so a creator preview can feed `PanelCourse` through its
 * own `CourseDataSource` without the RPC layer.
 */

export type CourseType = "standard" | "video";

export type CourseItemKind = "lesson" | "test";

/** The gating test that has to be passed before the item opens. */
export type LockReason = {
  gatingTestId: string;
  gatingTestTitle: string;
};

/** A lesson or a test in the list of a course. */
export type CourseItem = {
  /** Unique among all items of the course. */
  id: string;
  kind: CourseItemKind;
  title: string;
  isFree: boolean;
  locked: boolean;
  lockReason?: LockReason;
  /** A lesson: completed. A test: passed. */
  completed: boolean;
  /** Video length, 0 when unknown. */
  durationSeconds: number;
  thumbnailUrl?: string;
  /** Tests only: passing it unlocks the following sections. */
  gating: boolean;
};

/** A module (standard course) or a section (video course). */
export type CourseSection = {
  id: string;
  title: string;
  description: string;
  items: CourseItem[];
};

export type Course = {
  id: string;
  type: CourseType;
  title: string;
  description: string;
  coverUrl?: string;
  totalLessons: number;
  completedLessons: number;
  /** 0 to 100. */
  progressPercent: number;
  sections: CourseSection[];
  /** Tests of the whole course, after the last section. */
  finalItems: CourseItem[];
  /** Item to continue with; empty when everything is done. */
  resumeItemId: string;
};

export type ItemRef = {
  id: string;
  kind: CourseItemKind;
};

export type LessonVideo = {
  hlsUrl: string;
  posterUrl?: string;
  durationSeconds: number;
  /** Opaque video reference supplied by the progress service. */
  progressVideoRef?: string;
};

export type LessonAttachment = {
  id: string;
  name: string;
  /** Bytes. */
  size: number;
  url: string;
};

/**
 * The published check of a lesson: a short practice after it. The questions
 * come from `getTest(testId)`.
 */
export type LessonCheck = {
  testId: string;
  title: string;
  questionCount: number;
  attemptCount: number;
  /** The latest attempt, not the best; unset before the first one. */
  latestSubmissionId?: string;
  latestScorePercent?: number;
  /**
   * Questions the server placed inside the lesson (`Lesson.body` or
   * `Lesson.videoQuestionIds`); the others are in the end card. 0 or unset
   * when every question is at the end. Since 1.48.0.
   */
  inlineCount?: number;
  /**
   * Answering needs an attempt token (`CourseDataSource.startTestAttempt`,
   * after a Turnstile challenge). Unset or false: send none. Since 1.48.0.
   */
  attemptTokenRequired?: boolean;
  /** Only then does a failed start block the answers; otherwise the check goes on without a token. */
  captchaEnforced?: boolean;
  /** The Turnstile cData of the challenge. */
  captchaContext?: string;
  /** The stored version of the check: the key of the saved answers. */
  version?: string;
  /**
   * The open task of the latest attempt (since 1.49.0): `none` when the check
   * has no open task or the attempt sent no answer to it. Unset from an older
   * server.
   */
  openStatus?: OpenAnswerStatus;
};

/**
 * One piece of the lesson text, in order (since 1.48.0). `html` is a run of
 * whole top-level blocks of the lesson, sanitized by the server; `question`
 * is the id of a `TestQuestion` of the lesson check, shown between the
 * neighbouring pieces.
 */
export type LessonSegment =
  | { kind: "html"; html: string }
  | { kind: "question"; questionId: string };

export type Lesson = {
  id: string;
  sectionId: string;
  title: string;
  description: string;
  /** Raw HTML of the editor. Always pass it through `sanitizeLessonHtml`. */
  contentHtml: string;
  video?: LessonVideo;
  attachments: LessonAttachment[];
  prev?: ItemRef;
  next?: ItemRef;
  completed: boolean;
  /** Where the customer stopped the video. */
  positionSeconds: number;
  /** Watched coverage of the current video in basis points (0 to 10000). */
  watchedPercentBps?: number;
  /** 0 when the customer has not rated the lesson. */
  myRating: number;
  averageRating: number;
  ratingCount: number;
  /** When the signed URLs stop working. */
  urlsExpireAt?: Date;
  /** Unset when the lesson has no published check. */
  check?: LessonCheck;
  /**
   * The lesson text cut where check questions show (since 1.48.0). Empty or
   * unset: render `contentHtml` as before.
   */
  body?: LessonSegment[];
  /** Check questions shown right after the video, in order (since 1.48.0). */
  videoQuestionIds?: string[];
};

export type SaveProgressInput = {
  lessonId: string;
  completed: boolean;
  positionSeconds: number;
  durationSeconds: number;
  progressVideoRef?: string;
  /** Flat start/end pairs from HTMLMediaElement.played, in milliseconds. */
  playedRangesMs?: number[];
};

export type ProgressSaved = {
  completed: boolean;
  completedLessons: number;
  progressPercent: number;
  /** Watched coverage of the current video in basis points (0 to 10000). */
  watchedPercentBps?: number;
  /** False when the server could not store all coverage sent in this request. */
  watchAccepted?: boolean;
};

// Tests

export type TestChoice = { id: string; label: string };

export type TestQuestionConfig =
  | { type: "mcq"; choices: TestChoice[]; multiple: boolean }
  | {
      type: "todolist";
      steps: { id: string; label: string; required: boolean }[];
    }
  | { type: "fill_gap"; template: string; blanks: string[] }
  | { type: "sort_order"; items: TestChoice[] }
  /**
   * An open task (since 1.49.0): a text answer marked against the author's
   * criteria. Only in lesson checks, always last.
   */
  | { type: "open"; criteria: { text: string }[]; maxChars: number };

export type TestQuestion = {
  id: string;
  prompt: string;
  points: number;
  config: TestQuestionConfig;
};

export type QuestionAnswer =
  | { type: "mcq"; selectedIds: string[] }
  | { type: "todolist"; checkedIds: string[] }
  | { type: "fill_gap"; values: Record<string, string> }
  | { type: "sort_order"; orderedIds: string[] }
  /** The learner's text; empty means no answer (the task is skipped). */
  | { type: "open"; text: string };

/** Answers by question id. */
export type TestAnswers = Record<string, QuestionAnswer>;

export type Test = {
  id: string;
  title: string;
  description: string;
  gating: boolean;
  passThresholdPercent: number;
  /** 0 means unlimited. */
  attemptsAllowed: number;
  /** `undefined` when the attempts are unlimited. */
  attemptsLeft?: number;
  attemptCount: number;
  bestScorePercent: number;
  passed: boolean;
  questions: TestQuestion[];
  /** As `LessonCheck.attemptTokenRequired` (since 1.48.0). */
  attemptTokenRequired?: boolean;
  /** As `LessonCheck.captchaEnforced`. */
  captchaEnforced?: boolean;
  /** As `LessonCheck.captchaContext`. */
  captchaContext?: string;
  /** The stored version of the test (a decimal string); unset from an older server. */
  version?: string;
};

/** What `startTestAttempt` hands back (since 1.48.0). */
export type TestAttemptToken = {
  /** Empty when the server needs none for this test: send none then. */
  attemptToken: string;
  /** Renew before it, with a new challenge. */
  expiresAt?: Date;
};

/** Extra fields of an answer call (since 1.48.0). */
export type AnswerCallOptions = {
  /** From `startTestAttempt`; omitted when the test needs none. */
  attemptToken?: string;
};

export type TestSubmission = {
  id: string;
  scorePercent: number;
  passed: boolean;
  durationMs: number;
  createdAt?: Date;
};

export type QuestionResult = {
  questionId: string;
  correct: boolean;
  points: number;
  /** Only when the show-answers rule of the test allows it. */
  correctAnswer?: QuestionAnswer;
  /** Why the answer is right; set with `correctAnswer`. */
  explanation?: string;
  /** An open task only (since 1.49.0): its state and marks. */
  open?: OpenAnswerResult;
};

/**
 * The state of an open answer as the learner may see it (since 1.49.0).
 * `none`: no answer was sent. A value the server adds later reads as `pending`.
 */
export type OpenAnswerStatus =
  | "none"
  | "pending"
  | "graded"
  | "needs_review"
  | "rejected"
  | "revision"
  | "reviewed";

export type OpenCriterionResult = {
  text: string;
  covered: boolean;
  /** The author's hint; only for a missed criterion. */
  hint: string;
};

export type OpenAnswerResult = {
  status: OpenAnswerStatus;
  /** One per criterion once the answer is marked (`graded`, `reviewed`); empty otherwise. */
  criteria: OpenCriterionResult[];
  /** "Wskazówka AI" (`ai`) or "Wskazówka od autora" (`author`); unset when there is none. */
  feedback?: { text: string; source: "ai" | "author" };
  /** The author's comment (`revision`, and `reviewed` when they wrote one). */
  sellerComment: string;
  /** Why the answer waits for the author (an open string); empty otherwise. */
  reviewReason: string;
  /** "Przykładowa odpowiedź", once the answer is marked. */
  referenceAnswer: string;
};

/** The verdict on one answer of a lesson check. Nothing is stored. */
export type AnswerFeedback = {
  correct: boolean;
  /** Why the answer is right, written by the seller; may be empty. */
  explanation: string;
  correctAnswer?: QuestionAnswer;
};

export type TestResult = {
  submission: TestSubmission;
  results: QuestionResult[];
  attemptsLeft?: number;
  /**
   * False while an open answer is still being checked: poll
   * `getTestSubmission` (since 1.49.0). Unset from an older server: settled.
   */
  settled?: boolean;
  /** The server's polling pace; 0 when settled. */
  retryAfterSeconds?: number;
};

/** One stored attempt as `getTestSubmission` reads it (since 1.49.0). */
export type TestSubmissionState = {
  testId: string;
  /** Score and pass as they stand now (an author's review changes them). */
  submission: TestSubmission;
  /** When the attempt was sent: polling stops about a minute after it. */
  submittedAt?: Date;
  /** No open answer is still being checked. */
  settled: boolean;
  /** The server's polling pace in seconds; 0 when settled. */
  retryAfterSeconds: number;
  /** The learner's own answers (to prefill "Popraw odpowiedź"). */
  answers: TestAnswers;
  results: QuestionResult[];
};

export type TestSubmissionList = {
  submissions: TestSubmission[];
  bestScorePercent: number;
  attemptCount: number;
};

// Questions and ratings

export type LessonQuestion = {
  id: string;
  content: string;
  authorName: string;
  isMine: boolean;
  createdAt?: Date;
  answer?: { content: string; createdAt?: Date };
};

export type LessonRating = {
  myRating: number;
  averageRating: number;
  ratingCount: number;
};

export type CourseErrorCode =
  | "unauthorized"
  | "course_not_found"
  | "item_not_found"
  | "item_locked"
  | "no_attempts_left"
  | "invalid_argument"
  | "rate_limited"
  | "unavailable"
  /** No, expired or foreign attempt token: run the challenge again and retry once. */
  | "captcha_required"
  /** The security check was refused. */
  | "captcha_invalid"
  | "unknown";

/** Failure reported by a data source. */
export class CourseError extends Error {
  readonly code: CourseErrorCode;

  constructor(code: CourseErrorCode, message?: string) {
    super(message ?? code);
    this.name = "CourseError";
    this.code = code;
  }
}

/**
 * Everything `PanelCourse` needs from a backend, scoped to one course and one
 * customer. Methods reject with `CourseError` for failures the view can
 * explain (any other error is shown as a generic one).
 *
 * The default implementation is `createRpcCourseDataSource`; the creator
 * preview of the Bitsnap dashboard passes its own.
 */
export interface CourseDataSource {
  getCourse(): Promise<Course>;
  getLesson(lessonId: string): Promise<Lesson>;
  saveProgress(input: SaveProgressInput): Promise<ProgressSaved>;
  getTest(testId: string): Promise<Test>;
  submitTest(
    testId: string,
    answers: TestAnswers,
    durationMs: number,
    options?: AnswerCallOptions,
  ): Promise<TestResult>;
  listSubmissions(testId: string): Promise<TestSubmissionList>;
  /**
   * Grades one answer of a lesson check without storing it. Optional: a data
   * source without it shows no lesson checks.
   */
  getAnswerFeedback?(
    testId: string,
    questionId: string,
    answer: QuestionAnswer,
    options?: AnswerCallOptions,
  ): Promise<AnswerFeedback>;
  /**
   * Exchanges the token of a solved `lms_test_start` Turnstile challenge for
   * an attempt token (since 1.48.0). `idempotencyKey` lets a retry of the
   * same start reuse the Turnstile token. Optional: without it every answer
   * goes without a token, as before.
   */
  startTestAttempt?(
    testId: string,
    turnstileToken: string,
    idempotencyKey: string,
  ): Promise<TestAttemptToken>;
  /**
   * Reads one of the learner's own attempts with the state of its open
   * answers (since 1.49.0). Optional: without it an open answer shows the
   * state `submitTest` returned and is not polled.
   */
  getTestSubmission?(submissionId: string): Promise<TestSubmissionState>;
  listQuestions(lessonId: string): Promise<LessonQuestion[]>;
  askQuestion(lessonId: string, content: string): Promise<LessonQuestion>;
  rate(
    lessonId: string,
    score: number,
    comment?: string,
  ): Promise<LessonRating>;
}
