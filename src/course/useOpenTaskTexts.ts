import { useCourseView } from "./context";
import { getOpenTaskTexts, type OpenTaskTexts } from "./open-texts";

/** The open task texts of the current course view (its locale and `texts` overrides). */
export function useOpenTaskTexts(): OpenTaskTexts {
  const { texts, locale } = useCourseView();
  return getOpenTaskTexts(texts as Partial<OpenTaskTexts>, locale);
}
