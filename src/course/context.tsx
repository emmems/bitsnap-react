import { createContext, useContext } from "react";
import type { Instrument } from "@/src/analytics/instrument";
import type { AnswerStore } from "./answer-store";
import type { CaptchaSolver } from "./attempt";
import type { CourseTexts } from "./texts";
import type { CourseDataSource } from "./types";

export type CourseAnalytics = {
  /** `undefined` until the course has loaded. */
  courseId?: string;
  instrument: Instrument;
};

export type CourseViewContextValue = {
  dataSource: CourseDataSource;
  texts: CourseTexts;
  /** The locale of the view (since 1.49.0): lazily loaded texts follow it. */
  locale?: string;
  /** Creator preview: nothing the viewer does is saved as progress. */
  preview: boolean;
  /** Usage statistics; none without it. */
  analytics?: CourseAnalytics;
  /** Keeps inline answers until the attempt is stored; none without it. */
  answerStore?: AnswerStore;
  /** Scopes the stored answers to one learner (the access id of the course). */
  learnerId?: string;
  /** Solves the `lms_test_start` challenge of a test that needs an attempt token. */
  captchaSolver?: CaptchaSolver;
};

const CourseViewContext = createContext<CourseViewContextValue | undefined>(
  undefined,
);

export const CourseViewProvider = CourseViewContext.Provider;

export function useCourseView(): CourseViewContextValue {
  const value = useContext(CourseViewContext);
  if (value == null) {
    throw new Error("Course components have to be rendered inside PanelCourse");
  }
  return value;
}
