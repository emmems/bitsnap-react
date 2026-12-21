/**
 * `bitsnap-react/course-core` subpath (since 1.48.0): the DOM-free part of the
 * course view, for any client that renders a course itself (the Expo app).
 * No React, no DOM, no CSS: the domain types, the data source over
 * `UserPanelCourseService`, the pure rules (progress, answers, the questions
 * inside a lesson and the soft completion), the texts with their plural
 * forms, the `AnswerStore` contract and the polling helper.
 */
export * from "../course/types";
export * from "../course/logic";
export * from "../course/inline";
export {
  answerStoreKey,
  createMemoryAnswerStore,
  createStorageAnswerStore,
  safeAnswerStore,
  type AnswerStore,
  type StorageLike,
  type StoredInlineAnswers,
} from "../course/answer-store";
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
  createCourseDataSource,
  mapLessonBody,
  type CourseAuth,
  type CourseRpcClient,
} from "../course/datasource";
export {
  POLL_LIMIT_MS,
  nextPollDelay,
  pollSubmission,
  type PollState,
} from "../course/poll";
