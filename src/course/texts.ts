import { getLocale } from "../components/checkout/locale";
import { resolveTexts, type LocaleTables } from "../lib/texts";
import type { OpenTaskTexts } from "./open-texts";

/**
 * Every string of the course view. Pass a partial object through the `texts`
 * prop of `PanelCourse` to override any of them, whatever the locale.
 * Placeholders like `{count}` stay in overrides.
 */
export type CourseTexts = {
  back: string;
  loading: string;
  retry: string;
  errorGeneric: string;
  errorUnauthorized: string;
  errorNotFound: string;
  errorUnavailable: string;
  previewBadge: string;
  /** Placeholders `{done}` and `{total}`. */
  progressLessons: string;
  /** Placeholder `{percent}`. */
  progressPercent: string;
  contents: string;
  free: string;
  locked: string;
  /** Placeholder `{test}`. */
  lockedByTest: string;
  /** Placeholder `{test}`. */
  lockedPage: string;
  testBadge: string;
  completed: string;
  continueCourse: string;
  noItem: string;
  // Optional additions preserve compatibility with existing complete text objects.
  lessonsTab?: string;
  descriptionTab?: string;
  filesTab?: string;
  questionsTab?: string;
  upNext?: string;
  openNext?: string;
  courseCompleted?: string;
  lessonNavigation?: string;
  mobilePrev?: string;
  mobileNext?: string;
  // Course shell (header, outline rail, drawer, overview)
  courseOverview?: string;
  backToLesson?: string;
  hideOutline?: string;
  showOutline?: string;
  theaterMode?: string;
  outlineTitle?: string;
  /** Placeholders `{done}` and `{total}`. */
  outlineButton?: string;
  close?: string;
  /** Placeholders `{percent}`, `{done}` and `{total}`. */
  progressCompact?: string;
  previewNote?: string;
  previewQuestionsNote?: string;
  /** Placeholder `{test}`. */
  goToTest?: string;
  ratingTab?: string;
  completeAndNext?: string;
  nextLesson?: string;
  /** Placeholder `{time}`. */
  resumeFrom?: string;
  hubStart?: string;
  /** Placeholder `{title}`. */
  hubContinue?: string;
  hubRestart?: string;
  /** Placeholder `{n}`. */
  hubModule?: string;
  hubFinal?: string;
  hubSolveTest?: string;
  /** Placeholders `{done}` and `{total}`. */
  hubModuleProgress?: string;
  /** Placeholder `{percent}`. */
  testChipThreshold?: string;
  /** Placeholder `{count}`. */
  testChipAttempts?: string;
  testChipUnlimited?: string;
  testChipRequired?: string;
  testContinue?: string;
  // Lesson check (since 1.47.0)
  checkTitle?: string;
  /** Placeholder `{count}`: 1 (pytanie). */
  checkQuestionsOne?: string;
  /** Placeholder `{count}`: 2-4, 22-24... (pytania). */
  checkQuestionsFew?: string;
  /** Placeholder `{count}`: 0, 5-21, 25... (pytań). */
  checkQuestionsMany?: string;
  /** Placeholder `{minutes}`. */
  checkDuration?: string;
  checkOffer?: string;
  checkSkip?: string;
  checkStart?: string;
  /** Before the time estimate of a check that does not gate the lesson. */
  checkOptional?: string;
  checkRetake?: string;
  /** Placeholder `{percent}`. */
  checkLatest?: string;
  checkClose?: string;
  /** Placeholders `{current}` and `{total}`. */
  checkProgress?: string;
  checkSubmit?: string;
  checkGrading?: string;
  checkCorrect?: string;
  checkWrong?: string;
  /** Text alternative of the "right" icon. */
  checkSrCorrect?: string;
  /** Text alternative of the "wrong" icon. */
  checkSrWrong?: string;
  checkWhy?: string;
  checkNext?: string;
  /** Placeholders `{correct}` and `{total}`. */
  checkScore?: string;
  checkSummaryNote?: string;
  checkSaving?: string;
  /** A full set of inline answers came back after a reload, but no attempt holds it. */
  checkNotSaved?: string;
  checkSaveResult?: string;
  // Open task, the lesson card (since 1.49.0); the other screens: `OpenTaskTexts`
  openRevision?: string;
  openRevise?: string;
  openCardPending?: string;
  openCardWaiting?: string;
  openCardGraded?: string;
  openCardRejected?: string;
  openCardView?: string;
  /** The card's action while the open answer is not marked yet. */
  openCardViewAnswer?: string;
  /** An inline card left unanswered after the attempt was stored. */
  inlineLocked?: string;
  // Questions inside the lesson (since 1.48.0)
  inlineLabel?: string;
  /** The card's label when it follows the video. */
  inlineVideoLabel?: string;
  /** Placeholders `{current}` and `{total}`: the card's position. */
  inlinePosition?: string;
  /** "Czytaj dalej" of a card under the video: the lesson text follows. */
  inlineReadOnVideo?: string;
  /** Placeholders `{current}` and `{total}`: the card's name for screen readers. */
  inlineAria?: string;
  /** Placeholder `{count}`: 1. */
  inlineAnswerOne?: string;
  /** Placeholder `{count}`: 2-4, 22-24... */
  inlineAnswerFew?: string;
  /** Placeholder `{count}`: 0, 5-21, 25... */
  inlineAnswerMany?: string;
  inlineSkip?: string;
  inlineReadOn?: string;
  /** Placeholders `{answered}` and `{total}`. */
  inlineAnswered?: string;
  /** Graded choice rows: the learner's pick, a missed right one (multi). */
  checkYourChoice?: string;
  checkMissed?: string;
  /** Placeholders `{item}`, `{position}`, `{total}`: read out after a move. */
  sortMoved?: string;
  /** A failure the learner fixes by waiting a moment (too many answers at once). */
  errorRateLimited?: string;
  // Security check of test answers (since 1.48.0)
  /** The sheet that opens when Turnstile needs a click. */
  captchaTitle?: string;
  captchaBody?: string;
  /** The check was refused or closed; the answers are kept. */
  errorCaptcha?: string;
  // Lesson
  markComplete: string;
  markedComplete: string;
  prevItem: string;
  nextItem: string;
  attachments: string;
  download: string;
  autoplay: string;
  videoError: string;
  videoRetry: string;
  noContent: string;
  // Test
  testGating: string;
  testAttemptsLeft: string;
  testAttemptsUnlimited: string;
  testNoAttemptsLeft: string;
  testPassThreshold: string;
  testBestScore: string;
  testSubmit: string;
  testSubmitting: string;
  /** Placeholder `{count}`. */
  testUnanswered: string;
  testPassed: string;
  testFailed: string;
  /** Placeholder `{percent}`. */
  testScore: string;
  testCorrect: string;
  testIncorrect: string;
  testCorrectAnswer: string;
  testTryAgain: string;
  testPreviousAttempts: string;
  /** Placeholders `{percent}` and `{date}`. */
  testAttemptRow: string;
  testNoQuestions: string;
  mcqSingle: string;
  mcqMultiple: string;
  todoHint: string;
  todoRequired: string;
  gapPlaceholder: string;
  sortHint: string;
  /** Placeholder `{item}`: the label of the moved item. */
  moveUp: string;
  /** Placeholder `{item}`. */
  moveDown: string;
  // Questions and ratings
  questionsTitle: string;
  questionsEmpty: string;
  questionPlaceholder: string;
  questionSubmit: string;
  questionSent: string;
  questionMine: string;
  questionTeamAnswer: string;
  rateTitle: string;
  /** Placeholder `{n}`. */
  rateStar: string;
  ratePlaceholder: string;
  rateSubmit: string;
  rateSaved: string;
  /** Placeholders `{average}` and `{count}`. */
  rateAverage: string;
} & Partial<OpenTaskTexts>;

/** The keys of the tables below (the open task's screens have their own: `OPEN_TASK_TEXT_TABLES`). */
type CourseTableKey = Exclude<keyof CourseTexts, keyof OpenTaskTexts>;

export const COURSE_TEXT_TABLES: LocaleTables<CourseTableKey> = {
  pl: {
    back: "Wróć",
    loading: "Ładowanie kursu...",
    retry: "Spróbuj ponownie",
    errorGeneric: "Nie udało się załadować danych. Spróbuj ponownie za chwilę.",
    errorUnauthorized:
      "Nie masz dostępu do tego kursu. Zaloguj się ponownie lub skontaktuj się z pomocą.",
    errorNotFound: "Nie znaleziono tego kursu lub lekcji.",
    errorUnavailable:
      "Kurs jest chwilowo niedostępny. Spróbuj ponownie za chwilę.",
    previewBadge: "Podgląd",
    progressLessons: "{done} z {total} lekcji",
    progressPercent: "{percent}% ukończono",
    contents: "Spis treści",
    free: "Darmowa",
    locked: "Zablokowane",
    lockedByTest: "Odblokuje je zaliczenie testu: {test}",
    lockedPage:
      "Ta lekcja jest zablokowana. Zalicz test „{test}”, aby ją odblokować.",
    testBadge: "Test",
    completed: "Ukończono",
    continueCourse: "Kontynuuj kurs",
    noItem: "Wybierz lekcję z listy.",
    lessonsTab: "Lekcje",
    descriptionTab: "Treść",
    filesTab: "Załączniki",
    questionsTab: "Pytania",
    upNext: "Następna lekcja: {title}",
    openNext: "Przejdź dalej",
    courseCompleted: "Kurs ukończony",
    lessonNavigation: "Nawigacja lekcji",
    mobilePrev: "Wstecz",
    mobileNext: "Dalej",
    courseOverview: "Przegląd kursu",
    backToLesson: "Wróć do lekcji",
    hideOutline: "Ukryj program",
    showOutline: "Pokaż program",
    theaterMode: "Tryb kinowy",
    outlineTitle: "Program kursu",
    outlineButton: "Program ({done}/{total})",
    close: "Zamknij",
    progressCompact: "{percent}% · {done}/{total}",
    previewNote:
      "Podgląd sprzedawcy: postęp, oceny, odpowiedzi w testach i pytania nie są zapisywane.",
    previewQuestionsNote: "W podglądzie nie można wysyłać pytań.",
    goToTest: "Przejdź do testu: {test}",
    ratingTab: "Ocena",
    completeAndNext: "Ukończ i przejdź dalej",
    nextLesson: "Następna lekcja",
    resumeFrom: "Wznawiasz od {time}",
    hubStart: "Rozpocznij kurs",
    hubContinue: "Kontynuuj: {title}",
    hubRestart: "Zacznij od początku",
    hubModule: "Moduł {n}",
    hubFinal: "Na zakończenie",
    hubSolveTest: "Rozwiąż test",
    hubModuleProgress: "{done}/{total} lekcji",
    testChipThreshold: "Próg {percent}%",
    testChipAttempts: "Próby: {count}",
    testChipUnlimited: "Próby: bez limitu",
    testChipRequired: "Wymagany",
    testContinue: "Przejdź dalej",
    checkTitle: "Sprawdzian po lekcji",
    checkQuestionsOne: "{count} pytanie",
    checkQuestionsFew: "{count} pytania",
    checkQuestionsMany: "{count} pytań",
    checkDuration: "ok. {minutes} min",
    checkOffer: "Sprawdź się",
    checkSkip: "Pomiń",
    checkStart: "Zacznij sprawdzian",
    checkOptional: "Dla chętnych",
    checkRetake: "Powtórz sprawdzian",
    checkLatest: "Ostatnia próba: {percent}%",
    checkClose: "Zamknij sprawdzian",
    checkProgress: "{current} z {total}",
    checkSubmit: "Sprawdź",
    checkGrading: "Sprawdzanie...",
    checkCorrect: "Dobrze!",
    checkWrong: "Nie tym razem",
    checkSrCorrect: "dobrze",
    checkSrWrong: "źle",
    checkWhy: "Dlaczego:",
    checkNext: "Dalej",
    checkScore: "{correct} z {total} dobrze",
    checkSummaryNote:
      "Możesz powtórzyć sprawdzian w każdej chwili. Karta lekcji pokaże ostatnią próbę.",
    checkSaving: "Zapisywanie wyniku...",
    checkNotSaved: "Wynik nie został zapisany",
    checkSaveResult: "Zapisz wynik",
    openRevision: "Autor kursu prosi o poprawkę",
    openRevise: "Popraw odpowiedź",
    openCardPending: "Sprawdzamy Twoją odpowiedź na zadanie",
    openCardWaiting: "Odpowiedź czeka na ocenę autora kursu",
    openCardGraded: "Zadanie ocenione: zobacz, które kryteria odpowiedź spełnia",
    openCardRejected: "Nie udało się ocenić odpowiedzi.",
    openCardView: "Zobacz ocenę",
    openCardViewAnswer: "Zobacz odpowiedź",
    inlineLocked: "Wynik sprawdzianu jest już zapisany.",
    inlineLabel: "Sprawdź się",
    inlineVideoLabel: "Pytanie do filmu",
    inlinePosition: "Pytanie {current} z {total}",
    inlineReadOnVideo: "Przejdź do treści lekcji",
    inlineAria: "Sprawdź się, pytanie {current} z {total} w tej lekcji",
    inlineAnswerOne: "Odpowiedz na {count} pytanie",
    inlineAnswerFew: "Odpowiedz na {count} pytania",
    inlineAnswerMany: "Odpowiedz na {count} pytań",
    inlineSkip: "Pomiń pytania i przejdź dalej",
    inlineReadOn: "Czytaj dalej",
    inlineAnswered: "{answered} z {total} odpowiedzi",
    checkYourChoice: "Twój wybór",
    checkMissed: "Pominięta poprawna odpowiedź",
    sortMoved: "„{item}”: miejsce {position} z {total}",
    errorRateLimited:
      "Za dużo odpowiedzi w krótkim czasie. Odczekaj chwilę i spróbuj ponownie.",
    captchaTitle: "Potwierdź, że to Ty",
    captchaBody:
      "Dokończ weryfikację, aby wrócić do pytań. Twoje odpowiedzi są zachowane.",
    errorCaptcha:
      "Nie udało się potwierdzić, że to Ty. Twoje odpowiedzi są zachowane, spróbuj ponownie.",
    markComplete: "Oznacz jako ukończoną",
    markedComplete: "Lekcja ukończona",
    prevItem: "Poprzednia",
    nextItem: "Następna",
    attachments: "Materiały do pobrania",
    download: "Pobierz",
    autoplay: "Autoodtwarzanie następnej lekcji",
    videoError: "Nie udało się odtworzyć wideo.",
    videoRetry: "Odśwież wideo",
    noContent: "Ta lekcja nie ma jeszcze treści.",
    testGating: "Zaliczenie tego testu odblokowuje kolejne lekcje.",
    testAttemptsLeft: "Pozostało prób: {count}",
    testAttemptsUnlimited: "Liczba prób nie jest ograniczona.",
    testNoAttemptsLeft: "Wykorzystano wszystkie próby.",
    testPassThreshold: "Próg zaliczenia: {percent}%",
    testBestScore: "Najlepszy wynik: {percent}%",
    testSubmit: "Sprawdź odpowiedzi",
    testSubmitting: "Sprawdzanie...",
    testUnanswered: "Pytania bez odpowiedzi: {count}",
    testPassed: "Test zaliczony",
    testFailed: "Test niezaliczony",
    testScore: "Wynik: {percent}%",
    testCorrect: "Poprawnie",
    testIncorrect: "Niepoprawnie",
    testCorrectAnswer: "Poprawna odpowiedź",
    testTryAgain: "Spróbuj ponownie",
    testPreviousAttempts: "Poprzednie podejścia",
    testAttemptRow: "{percent}% · {date}",
    testNoQuestions: "Ten test nie ma jeszcze pytań.",
    mcqSingle: "Wybierz jedną odpowiedź",
    mcqMultiple: "Zaznacz wszystkie poprawne odpowiedzi",
    todoHint: "Zaznacz wykonane kroki",
    todoRequired: "wymagany",
    gapPlaceholder: "uzupełnij",
    sortHint: "Ułóż elementy w poprawnej kolejności",
    moveUp: "Przesuń „{item}” w górę",
    moveDown: "Przesuń „{item}” w dół",
    questionsTitle: "Pytania do lekcji",
    questionsEmpty: "Nikt jeszcze nie zadał pytania.",
    questionPlaceholder: "Zadaj pytanie autorowi kursu",
    questionSubmit: "Wyślij pytanie",
    questionSent: "Pytanie wysłane.",
    questionMine: "Ty",
    questionTeamAnswer: "Odpowiedź autora",
    rateTitle: "Oceń lekcję",
    rateStar: "{n} z 5",
    ratePlaceholder: "Komentarz (opcjonalnie)",
    rateSubmit: "Zapisz ocenę",
    rateSaved: "Dziękujemy za ocenę.",
    rateAverage: "Średnia ocena {average} ({count})",
  },
  en: {
    back: "Back",
    loading: "Loading the course...",
    retry: "Try again",
    errorGeneric: "Could not load the data. Please try again in a moment.",
    errorUnauthorized:
      "You do not have access to this course. Sign in again or contact support.",
    errorNotFound: "This course or lesson was not found.",
    errorUnavailable:
      "The course is temporarily unavailable. Please try again in a moment.",
    previewBadge: "Preview",
    progressLessons: "{done} of {total} lessons",
    progressPercent: "{percent}% complete",
    contents: "Contents",
    free: "Free",
    locked: "Locked",
    lockedByTest: "Pass the test to unlock it: {test}",
    lockedPage: "This lesson is locked. Pass the test “{test}” to unlock it.",
    testBadge: "Test",
    completed: "Completed",
    continueCourse: "Continue the course",
    noItem: "Pick a lesson from the list.",
    lessonsTab: "Lessons",
    descriptionTab: "Content",
    filesTab: "Attachments",
    questionsTab: "Questions",
    upNext: "Next lesson: {title}",
    openNext: "Continue",
    courseCompleted: "Course completed",
    lessonNavigation: "Lesson navigation",
    mobilePrev: "Previous",
    mobileNext: "Next",
    courseOverview: "Course overview",
    backToLesson: "Back to the lesson",
    hideOutline: "Hide outline",
    showOutline: "Show outline",
    theaterMode: "Theater mode",
    outlineTitle: "Course outline",
    outlineButton: "Outline ({done}/{total})",
    close: "Close",
    progressCompact: "{percent}% · {done}/{total}",
    previewNote:
      "Seller preview: progress, ratings, test answers and questions are not saved.",
    previewQuestionsNote: "Questions cannot be sent in the preview.",
    goToTest: "Go to the test: {test}",
    ratingTab: "Rating",
    completeAndNext: "Complete and continue",
    nextLesson: "Next lesson",
    resumeFrom: "Resuming at {time}",
    hubStart: "Start the course",
    hubContinue: "Continue: {title}",
    hubRestart: "Start again",
    hubModule: "Module {n}",
    hubFinal: "To finish",
    hubSolveTest: "Take the test",
    hubModuleProgress: "{done}/{total} lessons",
    testChipThreshold: "Pass mark {percent}%",
    testChipAttempts: "Attempts: {count}",
    testChipUnlimited: "Attempts: unlimited",
    testChipRequired: "Required",
    testContinue: "Continue",
    checkTitle: "Lesson check",
    checkQuestionsOne: "{count} question",
    checkQuestionsFew: "{count} questions",
    checkQuestionsMany: "{count} questions",
    checkDuration: "about {minutes} min",
    checkOffer: "Check yourself",
    checkSkip: "Skip",
    checkStart: "Start the check",
    checkOptional: "Optional",
    checkRetake: "Retake the check",
    checkLatest: "Latest attempt: {percent}%",
    checkClose: "Close the check",
    checkProgress: "{current} of {total}",
    checkSubmit: "Check",
    checkGrading: "Checking...",
    checkCorrect: "Correct!",
    checkWrong: "Not this time",
    checkSrCorrect: "correct",
    checkSrWrong: "wrong",
    checkWhy: "Why:",
    checkNext: "Next",
    checkScore: "{correct} of {total} correct",
    checkSummaryNote:
      "You can retake the check at any time. The lesson shows your latest attempt.",
    checkSaving: "Saving the result...",
    checkNotSaved: "Your result was not saved",
    checkSaveResult: "Save the result",
    openRevision: "The course author asks for a correction",
    openRevise: "Edit your answer",
    openCardPending: "Checking your answer to the task",
    openCardWaiting: "Your answer is waiting for the course author",
    openCardGraded: "Task assessed: see which criteria your answer meets",
    openCardRejected: "We could not assess your answer.",
    openCardView: "See the assessment",
    openCardViewAnswer: "See your answer",
    inlineLocked: "The result of the check is already saved.",
    inlineLabel: "Check yourself",
    inlineVideoLabel: "About the video",
    inlinePosition: "Question {current} of {total}",
    inlineReadOnVideo: "Go to the lesson text",
    inlineAria: "Check yourself, question {current} of {total} in this lesson",
    inlineAnswerOne: "Answer {count} question",
    inlineAnswerFew: "Answer {count} questions",
    inlineAnswerMany: "Answer {count} questions",
    inlineSkip: "Skip the questions and continue",
    inlineReadOn: "Keep reading",
    inlineAnswered: "{answered} of {total} answered",
    checkYourChoice: "Your choice",
    checkMissed: "Correct answer you missed",
    sortMoved: "“{item}”: position {position} of {total}",
    errorRateLimited:
      "Too many answers in a short time. Wait a moment and try again.",
    captchaTitle: "Confirm it is you",
    captchaBody:
      "Finish the check to get back to the questions. Your answers are kept.",
    errorCaptcha:
      "We could not confirm it is you. Your answers are kept, try again.",
    markComplete: "Mark as completed",
    markedComplete: "Lesson completed",
    prevItem: "Previous",
    nextItem: "Next",
    attachments: "Downloads",
    download: "Download",
    autoplay: "Autoplay the next lesson",
    videoError: "The video could not be played.",
    videoRetry: "Reload the video",
    noContent: "This lesson has no content yet.",
    testGating: "Passing this test unlocks the following lessons.",
    testAttemptsLeft: "Attempts left: {count}",
    testAttemptsUnlimited: "The number of attempts is unlimited.",
    testNoAttemptsLeft: "You have used all attempts.",
    testPassThreshold: "Passing score: {percent}%",
    testBestScore: "Best score: {percent}%",
    testSubmit: "Check answers",
    testSubmitting: "Checking...",
    testUnanswered: "Unanswered questions: {count}",
    testPassed: "Test passed",
    testFailed: "Test not passed",
    testScore: "Score: {percent}%",
    testCorrect: "Correct",
    testIncorrect: "Incorrect",
    testCorrectAnswer: "Correct answer",
    testTryAgain: "Try again",
    testPreviousAttempts: "Previous attempts",
    testAttemptRow: "{percent}% · {date}",
    testNoQuestions: "This test has no questions yet.",
    mcqSingle: "Choose one answer",
    mcqMultiple: "Select all correct answers",
    todoHint: "Check the steps you have done",
    todoRequired: "required",
    gapPlaceholder: "fill in",
    sortHint: "Put the items in the correct order",
    moveUp: "Move “{item}” up",
    moveDown: "Move “{item}” down",
    questionsTitle: "Questions about this lesson",
    questionsEmpty: "Nobody has asked a question yet.",
    questionPlaceholder: "Ask the course author a question",
    questionSubmit: "Send question",
    questionSent: "Question sent.",
    questionMine: "You",
    questionTeamAnswer: "Answer from the author",
    rateTitle: "Rate this lesson",
    rateStar: "{n} of 5",
    ratePlaceholder: "Comment (optional)",
    rateSubmit: "Save rating",
    rateSaved: "Thanks for your rating.",
    rateAverage: "Average rating {average} ({count})",
  },
};

/** Course strings for a locale (library locale by default) with overrides. */
export function getCourseTexts(
  overrides?: Partial<CourseTexts>,
  locale: string = getLocale(),
): CourseTexts {
  // The open task's keys come from its own table (`getOpenTaskTexts`); an override of one is kept.
  return resolveTexts(COURSE_TEXT_TABLES, locale, overrides as Partial<Record<CourseTableKey, string>>) as CourseTexts;
}

/**
 * A string that is optional in `CourseTexts` (added after the first release),
 * with the default of the library's locale when a complete custom texts
 * object predates it.
 */
export function courseText(texts: CourseTexts, key: keyof CourseTexts): string {
  return texts[key] ?? getCourseTexts()[key] ?? "";
}

/**
 * Plural form of a count by the Polish rules (1 pytanie, 2-4 pytania,
 * 5 pytań, 22 pytania, 12 pytań). English uses the same keys: its "few" and
 * "many" strings are the same.
 */
export function pluralForm(count: number): "one" | "few" | "many" {
  const n = Math.abs(Math.trunc(count));
  if (n === 1) return "one";
  const lastDigit = n % 10;
  const lastTwo = n % 100;
  if (lastDigit >= 2 && lastDigit <= 4 && (lastTwo < 12 || lastTwo > 14)) {
    return "few";
  }
  return "many";
}

/** The keys of one count text, by plural form. */
export type PluralKeys = Record<ReturnType<typeof pluralForm>, keyof CourseTexts>;

const QUESTION_KEYS = {
  one: "checkQuestionsOne",
  few: "checkQuestionsFew",
  many: "checkQuestionsMany",
} as const satisfies PluralKeys;

const ANSWER_KEYS = {
  one: "inlineAnswerOne",
  few: "inlineAnswerFew",
  many: "inlineAnswerMany",
} as const satisfies PluralKeys;

/** The text of a count in its plural form, `{count}` filled in. */
export function pluralText(
  texts: CourseTexts,
  keys: PluralKeys,
  count: number,
): string {
  return courseText(texts, keys[pluralForm(count)]).replace(
    "{count}",
    String(count),
  );
}

/** "4 pytania", "5 pytań": the question count of a lesson check. */
export function questionCountText(texts: CourseTexts, count: number): string {
  return pluralText(texts, QUESTION_KEYS, count);
}

/** "Odpowiedz na 2 pytania": the bar of a lesson with unanswered inline questions. */
export function answerPromptText(texts: CourseTexts, count: number): string {
  return pluralText(texts, ANSWER_KEYS, count);
}

/** About 15 seconds per question, at least one minute. */
export function checkMinutes(questionCount: number): number {
  return Math.max(1, Math.round(questionCount / 4));
}
