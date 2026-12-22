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
  /** "Popraw odpowiedź": the send button, and why it waits for a change. */
  openSendRevised: string;
  openChangeFirst: string;
  /** Beside "Pomiń zadanie": what skipping costs. */
  openSkipNote: string;
  // The lesson check runner (lazy too): the verdict, the summary.
  /** "Dalej" of the last question: the summary follows. */
  checkSeeResult: string;
  /** More than one right choice. */
  checkCorrectAnswers: string;
  checkYourOrder: string;
  checkRightOrder: string;
  checkResultTitle: string;
  checkResultCorrect: string;
  checkResultPoints: string;
  /** Placeholders `{correct}` and `{total}`: the closed questions beside an open task. */
  checkClosedScore: string;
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
    openAiNote: "Odpowiedź oceni autor kursu lub AI według podanych kryteriów.",
    openSend: "Wyślij odpowiedź",
    openSending: "Wysyłamy odpowiedź…",
    openLoading: "Wczytujemy wynik…",
    openSkip: "Pomiń zadanie",
    openReviseNote: "Odpowiedzi na pytania zamknięte zostają. Poprawiasz tylko odpowiedź na zadanie.",
    openClosedAnswers: "Twoje odpowiedzi na pytania zamknięte ({count})",
    openClosedNone: "bez odpowiedzi",
    openChecking: "Sprawdzamy odpowiedź…",
    openCheckingNote: "Porównujemy odpowiedź z kryteriami. Zwykle trwa to kilka sekund.",
    openWaiting: "Czeka na sprawdzenie",
    openWaitingAuthor: "Tę odpowiedź sprawdzi autor kursu. Wynik zobaczysz w tej lekcji.",
    openWaitingLater: "Sprawdzanie trwa dłużej niż zwykle. Wróć do tej lekcji, aby zobaczyć wynik.",
    openGoOn: "Możesz iść dalej, lekcja jest już ukończona.",
    openMarkedAi: "Ocena AI",
    openMarkedAuthor: "Ocena autora kursu",
    openMet: "Spełnione kryteria — {met} z {total}",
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
    openSkippedNote: "Za pominięte zadanie otrzymujesz 0 pkt. Aby je wykonać, wybierz „Powtórz sprawdzian”.",
    openSent: "Wysłane {date}",
    openSendRevised: "Wyślij poprawioną odpowiedź",
    openChangeFirst: "Zmień odpowiedź przed ponownym wysłaniem.",
    openSkipNote: "Pominięte zadanie daje 0 pkt. Możesz powtórzyć sprawdzian.",
    checkSeeResult: "Zobacz wynik",
    checkCorrectAnswers: "Poprawne odpowiedzi",
    checkYourOrder: "Twoja kolejność",
    checkRightOrder: "Poprawna kolejność",
    checkResultTitle: "Wynik sprawdzianu",
    checkResultCorrect: "Poprawne odpowiedzi",
    checkResultPoints: "Wynik punktowy",
    checkClosedScore: "Pytania zamknięte · poprawne odpowiedzi {correct} z {total}",
  },
  en: {
    openAnswerLabel: "Your answer",
    openCriteria: "What we look for",
    openCounter: "{count} / {max}",
    openCounterSr: "{count} of {max} characters typed",
    openCounterLeft: "{count} characters left",
    openCounterFull: "Character limit reached: {max}",
    openAiNote: "The course author or AI will assess your answer against these criteria.",
    openSend: "Send answer",
    openSending: "Sending your answer…",
    openLoading: "Loading the result…",
    openSkip: "Skip this task",
    openReviseNote: "Your answers to the other questions stay. You only edit your answer to the task.",
    openClosedAnswers: "Your answers to the other questions ({count})",
    openClosedNone: "no answer",
    openChecking: "Checking your answer…",
    openCheckingNote: "We are comparing your answer with the criteria. It usually takes a few seconds.",
    openWaiting: "Waiting to be checked",
    openWaitingAuthor: "The course author will check this answer. You will see the result in this lesson.",
    openWaitingLater: "Checking takes longer than usual. Come back to this lesson to see the result.",
    openGoOn: "You can move on: the lesson is complete.",
    openMarkedAi: "AI assessment",
    openMarkedAuthor: "Course author's assessment",
    openMet: "Criteria met — {met} of {total}",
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
    openSkippedNote: "A skipped task scores 0 points. To do it, choose “Retake the check”.",
    openSent: "Sent {date}",
    openSendRevised: "Send the corrected answer",
    openChangeFirst: "Change your answer before you send it again.",
    openSkipNote: "A skipped task scores 0 points. You can retake the check.",
    checkSeeResult: "See the result",
    checkCorrectAnswers: "Correct answers",
    checkYourOrder: "Your order",
    checkRightOrder: "Correct order",
    checkResultTitle: "Your result",
    checkResultCorrect: "Correct answers",
    checkResultPoints: "Points score",
    checkClosedScore: "Closed questions · {correct} of {total} correct",
  },
};

/** The open task texts of a locale with the overrides of the course view. */
export function getOpenTaskTexts(
  overrides?: Partial<OpenTaskTexts>,
  locale: string = getLocale(),
): OpenTaskTexts {
  return resolveTexts(OPEN_TASK_TEXT_TABLES, locale, overrides);
}
