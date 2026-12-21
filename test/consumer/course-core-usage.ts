import { createConnectTransport } from "@connectrpc/connect-web";
import {
  answerPromptText,
  answerSet,
  answerStoreKey,
  createCourseClient,
  createCourseDataSource,
  getCourseTexts,
  inlineAnswerEvent,
  safeAnswerStore,
  splitCheckQuestions,
  type AnswerStore,
  type CourseDataSource,
  type CourseRpcClient,
  type InlineAnswers,
  type Lesson,
  type LessonSegment,
  type Test,
} from "bitsnap-react/course-core";
import {
  createSessionAnswerStore,
  safeAnswerStore as webSafeAnswerStore,
  type AnswerStore as WebAnswerStore,
  type InlineAnswers as WebInlineAnswers,
} from "bitsnap-react/course";

/** Consumer fixture of the DOM-free course core (an Expo app's view of it). */

const asyncStore: AnswerStore = {
  get: async () => undefined,
  set: async () => undefined,
  clear: async () => undefined,
};
const webStore: WebAnswerStore = createSessionAnswerStore();
const store = safeAnswerStore(asyncStore);
void store.get(answerStoreKey({ learnerId: "access-id", testId: "test-id", version: "v1" }));
void webSafeAnswerStore(webStore);
const webAnswers: WebInlineAnswers = {};
void webAnswers;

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
// What an Expo app does: its own transport, the course client, the data source.
const client: CourseRpcClient = createCourseClient(
  createConnectTransport({ baseUrl: "https://bitsnap.pl/api/rpc" }),
);
const ds: CourseDataSource = createCourseDataSource(client, {
  accessId: "a",
  accessToken: () => "t",
});
void ds.getCourse();
