/**
 * The texts of the open task's screens (since 1.49.0): the field, the result
 * states and their actions. Apart from `COURSE_TEXT_TABLES` because only the
 * lazily loaded views use them, so they stay out of the course entry. Each is
 * overridable through the `texts` prop of `PanelCourse`, like any other.
 * DOM-free: exported from `bitsnap-react/course-core` too.
 */
import { getLocale } from "../components/checkout/locale";
import { resolveTexts, type LocaleTables } from "../lib/texts";

export type OpenTaskTexts = {
  openAnswerLabel: string;
  openCriteria: string;
  /** Placeholders `{count}` and `{max}`. */
  openCounter: string;
  /** Placeholders `{count}` and `{max}`. */
  openCounterSr: string;
  openAiNote: string;
  openSend: string;
  openSending: string;
  openSkip: string;
  openReviseNote: string;
  openChecking: string;
  openCheckingNote: string;
  openWaiting: string;
  openWaitingAuthor: string;
  openWaitingLater: string;
  openGoOn: string;
  openMarkedAi: string;
  openMarkedAuthor: string;
  /** Placeholders `{met}` and `{total}`. */
  openMet: string;
  openCriterionMet: string;
  openCriterionMissed: string;
  openAuthorHint: string;
  openFeedbackAi: string;
  openFeedbackAuthor: string;
  openReference: string;
  openRejected: string;
  openRejectedNote: string;
  openTask: string;
  openRevisionComment: string;
  openSkipped: string;
  openSkippedNote: string;
  /** Placeholder `{date}`. */
  openSent: string;
};

export type OpenTaskTextKey = keyof OpenTaskTexts;

export const OPEN_TASK_TEXT_TABLES: LocaleTables<OpenTaskTextKey> = {
  pl: {
    openAnswerLabel: "Twoja odpowiedź",
    openCriteria: "Na co zwrócimy uwagę",
    openCounter: "{count} / {max}",
    openCounterSr: "Wpisano {count} z {max} znaków",
    openAiNote: "Odpowiedź sprawdza AI według kryteriów autora kursu.",
    openSend: "Wyślij odpowiedź",
    openSending: "Wysyłanie odpowiedzi...",
    openSkip: "Pomiń zadanie",
    openReviseNote: "Odpowiedzi na pytania zamknięte zostają. Poprawiasz tylko odpowiedź na zadanie.",
    openChecking: "Sprawdzamy odpowiedź…",
    openCheckingNote: "Porównujemy ją z kryteriami autora. To potrwa kilka sekund.",
    openWaiting: "Czeka na sprawdzenie",
    openWaitingAuthor: "Tę odpowiedź sprawdzi autor kursu. Wynik zobaczysz w tej lekcji.",
    openWaitingLater: "Wynik zobaczysz w tej lekcji.",
    openGoOn: "Możesz iść dalej, lekcja jest już ukończona.",
    openMarkedAi: "Ocena AI",
    openMarkedAuthor: "Ocena autora kursu",
    openMet: "{met} z {total} spełnione",
    openCriterionMet: "spełnione",
    openCriterionMissed: "niespełnione",
    openAuthorHint: "Autor:",
    openFeedbackAi: "Wskazówka AI",
    openFeedbackAuthor: "Wskazówka od autora",
    openReference: "Przykładowa odpowiedź",
    openRejected: "Nie możemy ocenić tej odpowiedzi",
    openRejectedNote: "Napisz ją własnymi słowami, na temat zadania.",
    openTask: "Zadanie",
    openRevisionComment: "Komentarz prowadzącego",
    openSkipped: "Zadanie pominięte",
    openSkippedNote: "Wrócisz do niego w każdej chwili: wybierz „Powtórz sprawdzian”.",
    openSent: "Wysłane {date}",
  },
  en: {
    openAnswerLabel: "Your answer",
    openCriteria: "What we look for",
    openCounter: "{count} / {max}",
    openCounterSr: "{count} of {max} characters typed",
    openAiNote: "AI checks your answer against the course author's criteria.",
    openSend: "Send answer",
    openSending: "Sending your answer...",
    openSkip: "Skip this task",
    openReviseNote: "Your answers to the other questions stay. You only edit your answer to the task.",
    openChecking: "Checking your answer…",
    openCheckingNote: "We are comparing it with the author's criteria. It takes a few seconds.",
    openWaiting: "Waiting to be checked",
    openWaitingAuthor: "The course author will check this answer. You will see the result in this lesson.",
    openWaitingLater: "You will see the result in this lesson.",
    openGoOn: "You can move on: the lesson is complete.",
    openMarkedAi: "AI assessment",
    openMarkedAuthor: "Course author's assessment",
    openMet: "{met} of {total} met",
    openCriterionMet: "met",
    openCriterionMissed: "not met",
    openAuthorHint: "Author:",
    openFeedbackAi: "AI tip",
    openFeedbackAuthor: "Tip from the author",
    openReference: "Sample answer",
    openRejected: "We can't assess this answer",
    openRejectedNote: "Write it in your own words and keep to the task.",
    openTask: "Task",
    openRevisionComment: "Instructor's comment",
    openSkipped: "Task skipped",
    openSkippedNote: "You can come back to it any time: choose “Retake the check”.",
    openSent: "Sent {date}",
  },
};

/** The open task texts of a locale with the overrides of the course view. */
export function getOpenTaskTexts(
  overrides?: Partial<OpenTaskTexts>,
  locale: string = getLocale(),
): OpenTaskTexts {
  return resolveTexts(OPEN_TASK_TEXT_TABLES, locale, overrides);
}
