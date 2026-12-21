import {
  answerPromptText,
  answerSet,
  answerStoreKey,
  createCourseDataSource,
  getCourseTexts,
  inlineAnswerEvent,
  safeAnswerStore,
  splitCheckQuestions,
  type AnswerStore,
  type CourseDataSource,
  type InlineAnswers,
  type Lesson,
  type LessonSegment,
  type Test,
} from "bitsnap-react/course-core";
import { createSessionAnswerStore, type AnswerStore as WebAnswerStore } from "bitsnap-react/course";

/** Consumer fixture of the DOM-free course core (an Expo app's view of it). */

const asyncStore: AnswerStore = {
  get: async () => undefined,
  set: async () => undefined,
  clear: async () => undefined,
};
const webStore: WebAnswerStore = createSessionAnswerStore();
const store = safeAnswerStore(asyncStore);
void store.get(answerStoreKey("test-id", "v1"));
void webStore;

declare const lesson: Lesson;
declare const test: Test;
const body: LessonSegment[] = lesson.body ?? [];
const layout = splitCheckQuestions(test, { body, videoQuestionIds: lesson.videoQuestionIds });
const answers: InlineAnswers = {};
const event = inlineAnswerEvent({
  inline: layout.inline,
  before: answers,
  after: answers,
  endCount: layout.end.length,
  lessonCompleted: lesson.completed,
  completionSent: false,
  attemptStored: false,
});
const complete: boolean = event.complete;
void complete;
void answerSet(test.questions, answers);
const label: string = answerPromptText(getCourseTexts(), 2);
void label;
declare const source: Parameters<typeof createCourseDataSource>[0];
const ds: CourseDataSource = createCourseDataSource(source, { accessId: "a", accessToken: "t" });
void ds;
