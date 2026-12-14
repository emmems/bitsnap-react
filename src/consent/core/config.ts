import type { ConsentChoices, ConsentConfig } from "@bitsnap/core/consent";

export {
  defaultConfig,
  fetchRemoteConfig,
  mergeConfig,
  safeColor,
  safeUrl,
} from "@bitsnap/core/consent";

export const DEFAULT_API_HOST = "https://bitsnap.pl";
export const DEFAULT_COLLECT_HOST = "https://collect.bitsnap.pl";

export type RemoteConsentConfig = {
  /** `false` when the project turned the banner off: nothing is shown, stored choices still apply. */
  enabled: boolean;
  config: Partial<ConsentConfig> | null;
};

export function parseCategoryList(value: string | null | undefined): ConsentChoices {
  const wanted = (value ?? "").split(",").map((item) => item.trim());
  return {
    analytics: wanted.includes("analytics"),
    marketing: wanted.includes("marketing"),
    preferences: wanted.includes("preferences"),
  };
}
