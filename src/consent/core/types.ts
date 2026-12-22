import type { ConsentCategory } from "@bitsnap/core/consent";

export type {
  BitsnapConsentApi,
  ConsentBranding,
  ConsentCategory,
  ConsentChangeDetail,
  ConsentChoices,
  ConsentConfig,
  ConsentLocale,
  ConsentOptions,
  ConsentPosition,
  ConsentService,
  ConsentState,
  ConsentTexts,
  ConsentTheme,
} from "@bitsnap/core/consent";

export const CONSENT_CATEGORIES: readonly ConsentCategory[] = [
  "analytics",
  "marketing",
  "preferences",
];

export const CONSENT_TEXT_KEYS = [
  "title",
  "description",
  "acceptAll",
  "rejectAll",
  "settings",
  "save",
  "close",
  "necessaryTitle",
  "necessaryDescription",
  "analyticsTitle",
  "analyticsDescription",
  "marketingTitle",
  "marketingDescription",
  "preferencesTitle",
  "preferencesDescription",
  "poweredBy",
] as const;
