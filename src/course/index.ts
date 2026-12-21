/**
 * `bitsnap-react/course` subpath: the course view of the customer panel.
 * Loaded lazily by `Panel`, so the main bundle does not carry it. Load
 * `bitsnap-react/dist/index.css` once, as for every other component.
 */
export { PanelCourse, type PanelCourseProps } from "./PanelCourse";
export {
  createRpcCourseDataSource,
  type RpcCourseDataSourceOptions,
} from "./rpc";
export { createCourseDataSource } from "./datasource";
export { sanitizeLessonHtml } from "./sanitize";
export {
  createMemoryAnswerStore,
  createSessionAnswerStore,
  createStorageAnswerStore,
  safeAnswerStore,
  type AnswerStore,
  type StoredInlineAnswers,
} from "./answer-store";
export type { InlineAnswer, InlineAnswers } from "./inline";
export type { CaptchaRequest, CaptchaSolver } from "./attempt";
export {
  COURSE_TEXT_TABLES,
  getCourseTexts,
  type CourseTexts,
} from "./texts";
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
  type TestAttemptToken,
} from "./types";
