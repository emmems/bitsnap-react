import { Code, ConnectError, type Client } from "@connectrpc/connect";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  PanelCourseFailure,
  PanelCourseItemKind,
  PanelCourseType,
  PanelOpenAnswerStatus,
  type PanelAnswer,
  type PanelOpenAnswerResult,
  type PanelQuestionResult,
  type PanelCourse,
  type PanelCourseItem,
  type PanelItemRef,
  type PanelLesson,
  type PanelLessonCheck,
  type PanelLessonQuestion,
  type PanelLessonSegment,
  type PanelTest,
  type PanelTestQuestion,
  type PanelTestSubmission,
  type UserPanelCourseService,
} from "../gen/proto/public/v1/user_panel_course_pb";
import {
  CourseError,
  type Course,
  type CourseDataSource,
  type CourseErrorCode,
  type CourseItem,
  type ItemRef,
  type Lesson,
  type LessonCheck,
  type LessonQuestion,
  type LessonSegment,
  type OpenAnswerResult,
  type OpenAnswerStatus,
  type QuestionAnswer,
  type QuestionResult,
  type Test,
  type TestAnswers,
  type TestQuestion,
  type TestSubmission,
  type TestSubmissionState,
} from "./types";

/** The part of the generated Connect client the data source calls. */
export type CourseRpcClient = Client<typeof UserPanelCourseService>;

export type CourseAuth = {
  /** `UserProduct.access_id` of the purchased course. */
  accessId: string;
  /** Panel session token; a function is read on every call. */
  accessToken: string | (() => string | undefined);
};

const FAILURE_CODES: Record<PanelCourseFailure, CourseErrorCode> = {
  [PanelCourseFailure.UNKNOWN]: "unknown",
  [PanelCourseFailure.UNAUTHORIZED]: "unauthorized",
  [PanelCourseFailure.COURSE_NOT_FOUND]: "course_not_found",
  [PanelCourseFailure.ITEM_NOT_FOUND]: "item_not_found",
  [PanelCourseFailure.ITEM_LOCKED]: "item_locked",
  [PanelCourseFailure.NO_ATTEMPTS_LEFT]: "no_attempts_left",
  [PanelCourseFailure.INVALID_ARGUMENT]: "invalid_argument",
  [PanelCourseFailure.RATE_LIMITED]: "rate_limited",
  [PanelCourseFailure.UNAVAILABLE]: "unavailable",
  [PanelCourseFailure.CAPTCHA_REQUIRED]: "captcha_required",
  [PanelCourseFailure.CAPTCHA_INVALID]: "captcha_invalid",
};

export function failureToCode(failure: PanelCourseFailure): CourseErrorCode {
  return FAILURE_CODES[failure] ?? "unknown";
}

/** Maps a transport error to a `CourseError`; other errors pass through. */
export function toCourseError(error: unknown): unknown {
  if (error instanceof CourseError) {
    return error;
  }
  const connectError = ConnectError.from(error);
  switch (connectError.code) {
    case Code.Unauthenticated:
    case Code.PermissionDenied:
      return new CourseError("unauthorized", connectError.rawMessage);
    case Code.NotFound:
      return new CourseError("course_not_found", connectError.rawMessage);
    case Code.ResourceExhausted:
      return new CourseError("rate_limited", connectError.rawMessage);
    case Code.Unavailable:
    case Code.DeadlineExceeded:
      return new CourseError("unavailable", connectError.rawMessage);
    default:
      return error;
  }
}

type Result<T> = {
  result:
    | { case: "success"; value: T }
    | { case: "failure"; value: PanelCourseFailure }
    | { case: undefined; value?: undefined };
};

/** The success value of a response, or a `CourseError` for a failure. */
export function unwrap<T>(response: Result<T>): T {
  const { result } = response;
  if (result.case === "success") {
    return result.value;
  }
  if (result.case === "failure") {
    throw new CourseError(failureToCode(result.value));
  }
  throw new CourseError("unknown", "empty response");
}

// Mapping from the protobuf messages

function mapItem(item: PanelCourseItem): CourseItem {
  return {
    id: item.id,
    kind:
      item.kind === PanelCourseItemKind.TEST ? "test" : "lesson",
    title: item.title,
    isFree: item.isFree,
    locked: item.locked,
    lockReason:
      item.locked && item.lockReason != null
        ? {
            gatingTestId: item.lockReason.gatingTestId,
            gatingTestTitle: item.lockReason.gatingTestTitle,
          }
        : undefined,
    completed: item.completed,
    durationSeconds: item.durationSeconds,
    thumbnailUrl: item.thumbnailUrl || undefined,
    gating: item.gating,
  };
}

export function mapCourse(course: PanelCourse): Course {
  return {
    id: course.id,
    type: course.type === PanelCourseType.VIDEO ? "video" : "standard",
    title: course.title,
    description: course.description,
    coverUrl: course.coverUrl || undefined,
    totalLessons: course.totalLessons,
    completedLessons: course.completedLessons,
    progressPercent: course.progressPercent,
    sections: course.sections.map((section) => ({
      id: section.id,
      title: section.title,
      description: section.description,
      items: section.items.map(mapItem),
    })),
    finalItems: course.finalItems.map(mapItem),
    resumeItemId: course.resumeItemId,
  };
}

function mapRef(ref: PanelItemRef | undefined): ItemRef | undefined {
  return ref == null
    ? undefined
    : {
        id: ref.id,
        kind: ref.kind === PanelCourseItemKind.TEST ? "test" : "lesson",
      };
}

/** The server's version as a key; 0 (an older server) is none. */
function versionOf(version: bigint): string | undefined {
  return version > BigInt(0) ? version.toString() : undefined;
}

const OPEN_STATUSES: Partial<Record<number, OpenAnswerStatus>> = {
  [PanelOpenAnswerStatus.NONE]: "none",
  [PanelOpenAnswerStatus.PENDING]: "pending",
  [PanelOpenAnswerStatus.GRADED]: "graded",
  [PanelOpenAnswerStatus.NEEDS_REVIEW]: "needs_review",
  [PanelOpenAnswerStatus.REJECTED]: "rejected",
  [PanelOpenAnswerStatus.REVISION]: "revision",
  [PanelOpenAnswerStatus.REVIEWED]: "reviewed",
};

/** The state of an open answer; UNSPECIFIED and any value this build does not know read as `pending`. */
export function mapOpenStatus(status: PanelOpenAnswerStatus | number): OpenAnswerStatus {
  return OPEN_STATUSES[status] ?? "pending";
}

export function mapOpenResult(open: PanelOpenAnswerResult): OpenAnswerResult {
  const feedback = open.feedback;
  return {
    status: mapOpenStatus(open.status),
    criteria: open.criteria.map((c) => ({ text: c.text, covered: c.covered, hint: c.hint })),
    feedback:
      feedback != null && feedback.text.trim() !== ""
        ? { text: feedback.text, source: feedback.source === "author" ? "author" : "ai" }
        : undefined,
    sellerComment: open.sellerComment,
    reviewReason: open.reviewReason,
    referenceAnswer: open.referenceAnswer,
  };
}

export function mapQuestionResult(r: PanelQuestionResult): QuestionResult {
  return {
    questionId: r.questionId,
    correct: r.correct,
    points: r.points,
    correctAnswer:
      r.correctAnswer != null ? mapAnswerFromProto(r.correctAnswer) : undefined,
    explanation: r.explanation || undefined,
    ...(r.open != null ? { open: mapOpenResult(r.open) } : {}),
  };
}

export function mapLessonCheck(
  check: PanelLessonCheck | undefined,
): LessonCheck | undefined {
  if (check == null || check.testId === "") return undefined;
  return {
    testId: check.testId,
    title: check.title,
    questionCount: check.questionCount,
    attemptCount: check.attemptCount,
    latestSubmissionId: check.latestSubmissionId || undefined,
    latestScorePercent: check.latestScorePercent,
    inlineCount: check.inlineCount,
    attemptTokenRequired: check.attemptTokenRequired,
    captchaEnforced: check.captchaEnforced,
    captchaContext: check.captchaContext || undefined,
    version: versionOf(check.version),
    // 0 (UNSPECIFIED) is an older server: no open task known.
    openStatus: check.openStatus === 0 ? undefined : mapOpenStatus(check.openStatus),
  };
}

/** The lesson body; a segment kind this build does not know is skipped. */
export function mapLessonBody(
  body: readonly PanelLessonSegment[],
): LessonSegment[] {
  const segments: LessonSegment[] = [];
  for (const segment of body) {
    switch (segment.kind.case) {
      case "html":
        segments.push({ kind: "html", html: segment.kind.value });
        break;
      case "questionId":
        if (segment.kind.value !== "") {
          segments.push({ kind: "question", questionId: segment.kind.value });
        }
        break;
      default:
        break;
    }
  }
  return segments;
}

export function mapLesson(lesson: PanelLesson): Lesson {
  return {
    id: lesson.id,
    sectionId: lesson.sectionId,
    title: lesson.title,
    description: lesson.description,
    contentHtml: lesson.contentHtml,
    video:
      lesson.video != null && lesson.video.hlsUrl !== ""
        ? {
            hlsUrl: lesson.video.hlsUrl,
            posterUrl: lesson.video.posterUrl || undefined,
            durationSeconds: lesson.video.durationSeconds,
            ...(lesson.video.progressVideoRef && {
              progressVideoRef: lesson.video.progressVideoRef,
            }),
          }
        : undefined,
    attachments: lesson.attachments.map((a) => ({
      id: a.id,
      name: a.name,
      size: Number(a.size),
      url: a.url,
    })),
    prev: mapRef(lesson.prev),
    next: mapRef(lesson.next),
    completed: lesson.completed,
    positionSeconds: lesson.positionSeconds,
    ...(lesson.watchedPercentBps != null && {
      watchedPercentBps: lesson.watchedPercentBps,
    }),
    myRating: lesson.myRating,
    averageRating: lesson.averageRating,
    ratingCount: lesson.ratingCount,
    urlsExpireAt:
      lesson.urlsExpireAt != null ? timestampDate(lesson.urlsExpireAt) : undefined,
    check: mapLessonCheck(lesson.check),
    body: mapLessonBody(lesson.body),
    videoQuestionIds: lesson.videoQuestionIds.filter((id) => id !== ""),
  };
}

function mapQuestion(question: PanelTestQuestion): TestQuestion | undefined {
  const base = { id: question.id, prompt: question.prompt, points: question.points };
  const { config } = question;
  switch (config.case) {
    case "mcq":
      return {
        ...base,
        config: {
          type: "mcq",
          choices: config.value.choices.map((c) => ({ id: c.id, label: c.label })),
          multiple: config.value.multiple,
        },
      };
    case "todolist":
      return {
        ...base,
        config: {
          type: "todolist",
          steps: config.value.steps.map((s) => ({
            id: s.id,
            label: s.label,
            required: s.required,
          })),
        },
      };
    case "fillGap":
      return {
        ...base,
        config: {
          type: "fill_gap",
          template: config.value.template,
          blanks: [...config.value.blanks],
        },
      };
    case "sortOrder":
      return {
        ...base,
        config: {
          type: "sort_order",
          items: config.value.items.map((c) => ({ id: c.id, label: c.label })),
        },
      };
    case "openAnswer":
      return {
        ...base,
        config: {
          type: "open",
          criteria: config.value.criteria.map((c) => ({ text: c.text })),
          maxChars: config.value.maxChars,
        },
      };
    default:
      // A kind this version of the panel does not know.
      return undefined;
  }
}

export function mapTest(test: PanelTest): Test {
  return {
    id: test.id,
    title: test.title,
    description: test.description,
    gating: test.gating,
    passThresholdPercent: test.passThresholdPercent,
    attemptsAllowed: test.attemptsAllowed,
    attemptsLeft: test.attemptsLeft,
    attemptCount: test.attemptCount,
    bestScorePercent: test.bestScorePercent,
    passed: test.passed,
    questions: test.questions
      .map(mapQuestion)
      .filter((q): q is TestQuestion => q != null),
    attemptTokenRequired: test.attemptTokenRequired,
    captchaEnforced: test.captchaEnforced,
    captchaContext: test.captchaContext || undefined,
    version: versionOf(test.version),
  };
}

export function mapSubmission(submission: PanelTestSubmission): TestSubmission {
  return {
    id: submission.id,
    scorePercent: submission.scorePercent,
    passed: submission.passed,
    durationMs: Number(submission.durationMs),
    createdAt:
      submission.createdAt != null ? timestampDate(submission.createdAt) : undefined,
  };
}

export function mapAnswerFromProto(answer: PanelAnswer): QuestionAnswer | undefined {
  const { value } = answer;
  switch (value.case) {
    case "mcq":
      return { type: "mcq", selectedIds: [...value.value.selectedIds] };
    case "todolist":
      return { type: "todolist", checkedIds: [...value.value.checkedIds] };
    case "fillGap":
      return { type: "fill_gap", values: { ...value.value.values } };
    case "sortOrder":
      return { type: "sort_order", orderedIds: [...value.value.orderedIds] };
    case "open":
      return { type: "open", text: value.value.text };
    default:
      return undefined;
  }
}

/** Request shape of an answer (plain init object of `PanelAnswer`). */
export function mapAnswerToProto(questionId: string, answer: QuestionAnswer) {
  switch (answer.type) {
    case "mcq":
      return {
        questionId,
        value: { case: "mcq" as const, value: { selectedIds: answer.selectedIds } },
      };
    case "todolist":
      return {
        questionId,
        value: { case: "todolist" as const, value: { checkedIds: answer.checkedIds } },
      };
    case "fill_gap":
      return {
        questionId,
        value: { case: "fillGap" as const, value: { values: answer.values } },
      };
    case "sort_order":
      return {
        questionId,
        value: { case: "sortOrder" as const, value: { orderedIds: answer.orderedIds } },
      };
    case "open":
      return {
        questionId,
        value: { case: "open" as const, value: { text: answer.text } },
      };
  }
}

function mapLessonQuestion(question: PanelLessonQuestion): LessonQuestion {
  return {
    id: question.id,
    content: question.content,
    authorName: question.authorName,
    isMine: question.isMine,
    createdAt:
      question.createdAt != null ? timestampDate(question.createdAt) : undefined,
    answer:
      question.answer != null
        ? {
            content: question.answer.content,
            createdAt:
              question.answer.createdAt != null
                ? timestampDate(question.answer.createdAt)
                : undefined,
          }
        : undefined,
  };
}

/**
 * Data source over `UserPanelCourseService`. Every call carries the access id
 * and the panel session token; failures become `CourseError`.
 */
export function createCourseDataSource(
  client: CourseRpcClient,
  auth: CourseAuth,
): CourseDataSource {
  const credentials = () => ({
    accessId: auth.accessId,
    accessToken:
      typeof auth.accessToken === "function"
        ? (auth.accessToken() ?? "")
        : auth.accessToken,
  });

  async function call<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw toCourseError(error);
    }
  }

  return {
    getCourse: () =>
      call(async () => mapCourse(unwrap(await client.getCourse(credentials())))),

    getLesson: (lessonId) =>
      call(async () =>
        mapLesson(unwrap(await client.getLesson({ ...credentials(), lessonId }))),
      ),

    saveProgress: (input) =>
      call(async () => {
        const saved = unwrap(
          await client.saveLessonProgress({ ...credentials(), ...input }),
        );
        return {
          completed: saved.completed,
          completedLessons: saved.completedLessons,
          progressPercent: saved.progressPercent,
          ...(saved.watchedPercentBps != null && {
            watchedPercentBps: saved.watchedPercentBps,
          }),
          ...(saved.watchAccepted != null && { watchAccepted: saved.watchAccepted }),
        };
      }),

    getTest: (testId) =>
      call(async () =>
        mapTest(unwrap(await client.getTest({ ...credentials(), testId }))),
      ),

    submitTest: (testId, answers: TestAnswers, durationMs, options) =>
      call(async () => {
        const result = unwrap(
          await client.submitTest({
            ...credentials(),
            testId,
            attemptToken: options?.attemptToken ?? "",
            durationMs: BigInt(Math.max(0, Math.round(durationMs))),
            answers: Object.entries(answers).map(([questionId, answer]) =>
              mapAnswerToProto(questionId, answer),
            ),
          }),
        );
        if (result.submission == null) {
          throw new CourseError("unknown", "missing submission");
        }
        return {
          submission: mapSubmission(result.submission),
          results: result.results.map(mapQuestionResult),
          attemptsLeft: result.attemptsLeft,
          settled: result.settled,
          retryAfterSeconds: result.retryAfterSeconds,
        };
      }),

    getTestSubmission: (submissionId) =>
      call(async (): Promise<TestSubmissionState> => {
        const read = unwrap(
          await client.getTestSubmission({ ...credentials(), submissionId }),
        );
        if (read.submission == null) {
          throw new CourseError("unknown", "missing submission");
        }
        const answers: TestAnswers = {};
        for (const answer of read.answers) {
          const value = mapAnswerFromProto(answer);
          if (value != null && answer.questionId !== "") answers[answer.questionId] = value;
        }
        return {
          testId: read.testId,
          submission: mapSubmission(read.submission),
          submittedAt: read.submittedAt != null ? timestampDate(read.submittedAt) : undefined,
          settled: read.settled,
          retryAfterSeconds: read.retryAfterSeconds,
          answers,
          results: read.results.map(mapQuestionResult),
        };
      }),

    listSubmissions: (testId) =>
      call(async () => {
        const list = unwrap(
          await client.listTestSubmissions({ ...credentials(), testId }),
        );
        return {
          submissions: list.submissions.map(mapSubmission),
          bestScorePercent: list.bestScorePercent,
          attemptCount: list.attemptCount,
        };
      }),

    getAnswerFeedback: (testId, questionId, answer, options) =>
      call(async () => {
        const feedback = unwrap(
          await client.getAnswerFeedback({
            ...credentials(),
            testId,
            attemptToken: options?.attemptToken ?? "",
            answer: mapAnswerToProto(questionId, answer),
          }),
        );
        return {
          correct: feedback.correct,
          explanation: feedback.explanation,
          correctAnswer:
            feedback.correctAnswer != null
              ? mapAnswerFromProto(feedback.correctAnswer)
              : undefined,
        };
      }),

    startTestAttempt: (testId, turnstileToken, idempotencyKey) =>
      call(async () => {
        const started = unwrap(
          await client.startTestAttempt({
            ...credentials(),
            testId,
            turnstileToken,
            idempotencyKey,
          }),
        );
        return {
          attemptToken: started.attemptToken,
          expiresAt:
            started.attemptToken !== "" && started.expiresAt != null
              ? timestampDate(started.expiresAt)
              : undefined,
        };
      }),

    listQuestions: (lessonId) =>
      call(async () =>
        unwrap(
          await client.listLessonQuestions({ ...credentials(), lessonId }),
        ).questions.map(mapLessonQuestion),
      ),

    askQuestion: (lessonId, content) =>
      call(async () =>
        mapLessonQuestion(
          unwrap(
            await client.askLessonQuestion({
              ...credentials(),
              lessonId,
              content,
            }),
          ),
        ),
      ),

    rate: (lessonId, score, comment = "") =>
      call(async () => {
        const rating = unwrap(
          await client.rateLesson({ ...credentials(), lessonId, score, comment }),
        );
        return {
          myRating: rating.myRating,
          averageRating: rating.averageRating,
          ratingCount: rating.ratingCount,
        };
      }),
  };
}
