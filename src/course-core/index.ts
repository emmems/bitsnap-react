/**
 * `bitsnap-react/course-core` subpath (since 1.48.0): the DOM-free part of the
 * course view, for any client that renders a course itself (the Expo app).
 * No React, no DOM, no CSS: the domain types, the Connect client and data
 * source over `UserPanelCourseService`, the pure rules (progress, answers, the
 * questions inside a lesson and the soft completion), the texts with their
 * plural forms, the `AnswerStore` contract with its key builder, and the
 * Turnstile gate of a test attempt (`createTestAttempt` over a `CaptchaSolver`
 * the client brings, e.g. a WebView of the challenge page), and the open task
 * of a lesson check (`createOpenTaskSession`: send, skip, the polling of its
 * grade, "Popraw odpowiedź"; since 1.49.0).
 *
 * Named exports only: what is here is the public contract. Helpers of the web
 * player (formatting, the sort and gap editors) stay out.
 */
import { createClient, type Transport } from "@connectrpc/connect";
import { UserPanelCourseService } from "../gen/proto/public/v1/user_panel_course_pb";
import type { CourseRpcClient } from "../course/datasource";

// Types
export {
  CourseError,
  type AnswerCallOptions,
  type AnswerFeedback,
  type Course,
  type CourseDataSource,
  type CourseErrorCode,
  type CourseItem,
  type CourseItemKind,
  type CourseSection,
  type CourseType,
  type ItemRef,
  type Lesson,
  type LessonAttachment,
  type LessonCheck,
  type LessonQuestion,
  type LessonRating,
  type LessonSegment,
  type LessonVideo,
  type LockReason,
  type OpenAnswerResult,
  type OpenAnswerStatus,
  type OpenCriterionResult,
  type ProgressSaved,
  type QuestionAnswer,
  type QuestionResult,
  type SaveProgressInput,
  type Test,
  type TestAnswers,
  type TestChoice,
  type TestQuestion,
  type TestQuestionConfig,
  type TestResult,
  type TestSubmission,
  type TestSubmissionList,
  type TestSubmissionState,
  type TestAttemptToken,
} from "../course/types";

// Data source
export {
  createCourseDataSource,
  type CourseAuth,
  type CourseRpcClient,
} from "../course/datasource";

/**
 * The Connect client of `UserPanelCourseService` over a transport of your
 * choice (e.g. `createConnectTransport({ baseUrl: "https://bitsnap.pl/api/rpc" })`
 * from `@connectrpc/connect-web`), for `createCourseDataSource`.
 */
export function createCourseClient(transport: Transport): CourseRpcClient {
  return createClient(UserPanelCourseService, transport);
}

// Progress and answer rules
export {
  COMPLETE_AT_FRACTION,
  PROGRESS_SAVE_INTERVAL_MS,
  computeProgress,
  countUnanswered,
  emptyAnswer,
  findItem,
  flattenItems,
  getAdjacentItems,
  isAnswered,
  isKnownQuestion,
  isPlaybackComplete,
  isSaveDue,
  markLessonCompleted,
  resolveInitialItemId,
  resumePosition,
  type FlatItem,
} from "../course/logic";

// Questions inside a lesson
export {
  allInlineAnswered,
  answerSet,
  checkVersion,
  dedupePlacements,
  hasPlacedQuestions,
  inlineAnswerEvent,
  placedQuestionIds,
  recordInlineAnswer,
  splitCheckQuestions,
  unansweredInline,
  type CheckLayout,
  type InlineAnswer,
  type InlineAnswers,
  type InlineEvent,
} from "../course/inline";

// Texts
export { fillTemplate } from "../course/logic";
export {
  COURSE_TEXT_TABLES,
  answerPromptText,
  checkMinutes,
  courseText,
  getCourseTexts,
  pluralForm,
  pluralText,
  questionCountText,
  type CourseTexts,
  type PluralKeys,
} from "../course/texts";

export {
  OPEN_TASK_TEXT_TABLES,
  getOpenTaskTexts,
  type OpenTaskTextKey,
  type OpenTaskTexts,
} from "../course/open-texts";

// Security check of an attempt (Turnstile `lms_test_start`)
export {
  ATTEMPT_TOKEN_MARGIN_MS,
  attemptGate,
  createTestAttempt,
  type AttemptGate,
  type CaptchaRequest,
  type CaptchaSolver,
  type RunOptions,
  type TestAttempt,
} from "../course/attempt";

// Answer store
export {
  answerStoreKey,
  createMemoryAnswerStore,
  safeAnswerStore,
  type AnswerStore,
  type SafeAnswerStore,
  type StoredInlineAnswers,
} from "../course/answer-store";
export { readOpenDraft, saveOpenDraft } from "../course/open-drafts";

// Polling of a stored attempt (an open answer being checked)
export {
  POLL_LIMIT_MS,
  nextPollDelay,
  pollSubmission,
  watchSubmission,
  type PollOptions,
  type PollState,
  type PollStop,
} from "../course/poll";

// Open task (since 1.49.0)
export {
  OPEN_ANSWER_MAX_CHARS,
  canReviseOpen,
  counterAnnouncement,
  clampOpenText,
  closedAnswers,
  combineOpenStatuses,
  createOpenTaskSession,
  criteriaMet,
  isOpenQuestion,
  markedBy,
  openAttemptCompletesLesson,
  latestPercentFinal,
  openCardAction,
  openMaxChars,
  openResultOf,
  openStatusOfAttempt,
  openTaskScreen,
  type OpenTaskScreen,
  type OpenTaskSession,
  type OpenTaskSessionOptions,
  type OpenTaskState,
} from "../course/open-answer";
