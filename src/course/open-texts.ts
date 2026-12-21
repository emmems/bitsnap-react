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
  /** Placeholders `{count}` and `{max}`: the field's description. */
  openCounterSr: string;
  /** Placeholder `{count}`: read out once 50 and once 10 characters are left. */
  openCounterLeft: string;
  /** Placeholder `{max}`: read out when the field is full. */
  openCounterFull: string;
  openAiNote: string;
  openSend: string;
  openSending: string;
  openLoading: string;
  openSkip: string;
  openReviseNote: string;
  /** Placeholder `{count}`: the collapsed list of the closed answers while revising. */
  openClosedAnswers: string;
  openClosedNone: string;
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
    openCounterLeft: "Zostało {count} znaków",
    openCounterFull: "Wpisano największą liczbę znaków: {max}",
    openAiNote: "Odpowiedź sprawdza AI według kryteriów autora kursu.",
    openSend: "Wyślij odpowiedź",
    openSending: "Wysyłamy odpowiedź…",
    openLoading: "Wczytujemy wynik…",
    openSkip: "Pomiń zadanie",
    openReviseNote: "Odpowiedzi na pytania zamknięte zostają. Poprawiasz tylko odpowiedź na zadanie.",
    openClosedAnswers: "Twoje odpowiedzi na pytania zamknięte ({count})",
    openClosedNone: "bez odpowiedzi",
    openChecking: "Sprawdzamy odpowiedź…",
    openCheckingNote: "Porównujemy ją z kryteriami autora kursu. To potrwa kilka sekund.",
    openWaiting: "Czeka na sprawdzenie",
    openWaitingAuthor: "Tę odpowiedź sprawdzi autor kursu. Wynik zobaczysz w tej lekcji.",
    openWaitingLater: "Wynik zobaczysz w tej lekcji.",
    openGoOn: "Możesz iść dalej, lekcja jest już ukończona.",
    openMarkedAi: "Ocena AI",
    openMarkedAuthor: "Ocena autora kursu",
    openMet: "{met} z {total} spełnione",
    openCriterionMet: "spełnione",
    openCriterionMissed: "niespełnione",
    openAuthorHint: "Autor kursu:",
    openFeedbackAi: "Wskazówka AI",
    openFeedbackAuthor: "Wskazówka od autora kursu",
    openReference: "Przykładowa odpowiedź",
    openRejected: "Nie możemy ocenić tej odpowiedzi",
    openRejectedNote: "Napisz ją własnymi słowami, na temat zadania.",
    openTask: "Zadanie",
    openRevisionComment: "Komentarz autora kursu",
    openSkipped: "Zadanie pominięte",
    openSkippedNote: "Wrócisz do niego w każdej chwili: wybierz „Powtórz sprawdzian”.",
    openSent: "Wysłane {date}",
  },
  en: {
    openAnswerLabel: "Your answer",
    openCriteria: "What we look for",
    openCounter: "{count} / {max}",
    openCounterSr: "{count} of {max} characters typed",
    openCounterLeft: "{count} characters left",
    openCounterFull: "Character limit reached: {max}",
    openAiNote: "AI checks your answer against the course author's criteria.",
    openSend: "Send answer",
    openSending: "Sending your answer…",
    openLoading: "Loading the result…",
    openSkip: "Skip this task",
    openReviseNote: "Your answers to the other questions stay. You only edit your answer to the task.",
    openClosedAnswers: "Your answers to the other questions ({count})",
    openClosedNone: "no answer",
    openChecking: "Checking your answer…",
    openCheckingNote: "We are comparing it with the course author's criteria. It takes a few seconds.",
    openWaiting: "Waiting to be checked",
    openWaitingAuthor: "The course author will check this answer. You will see the result in this lesson.",
    openWaitingLater: "You will see the result in this lesson.",
    openGoOn: "You can move on: the lesson is complete.",
    openMarkedAi: "AI assessment",
    openMarkedAuthor: "Course author's assessment",
    openMet: "{met} of {total} met",
    openCriterionMet: "met",
    openCriterionMissed: "not met",
    openAuthorHint: "Course author:",
    openFeedbackAi: "AI tip",
    openFeedbackAuthor: "Tip from the course author",
    openReference: "Sample answer",
    openRejected: "We can't assess this answer",
    openRejectedNote: "Write it in your own words and keep to the task.",
    openTask: "Task",
    openRevisionComment: "Course author's comment",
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
