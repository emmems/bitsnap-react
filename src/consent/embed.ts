import { showAsBar } from "./bar";
import { createConsent } from "./core/controller";
import { mergeConfig, parseCategoryList, safeColor } from "./core/config";
import type {
  BitsnapConsentApi,
  ConsentBranding,
  ConsentConfig,
  ConsentOptions,
  ConsentService,
} from "./core/types";

declare global {
  interface Window {
    BitsnapConsent?: BitsnapConsentApi;
  }
}

function parseJson(raw: string | undefined): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function parseBranding(raw: string | undefined): ConsentBranding | undefined {
  const parsed = parseJson(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const branding = mergeConfig({ branding: parsed as ConsentBranding }).branding;
  return branding && Object.keys(branding).length > 0 ? branding : undefined;
}

function parseServices(raw: string | undefined): ConsentService[] | undefined {
  const parsed = parseJson(raw);
  if (!Array.isArray(parsed)) return undefined;
  const items: ConsentService[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const { name, category, cookies } = item as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim()) continue;
    items.push({
      name: name.trim(),
      category: category as ConsentService["category"],
      ...(Array.isArray(cookies) ? { cookies: cookies as string[] } : {}),
    });
  }
  return mergeConfig({ services: items }).services.map(({ name, category, cookies }) =>
    cookies ? { name, category, cookies } : { name, category },
  );
}

/** Reads the `data-*` attributes of the embed `<script>` tag. */
export function readScriptOptions(script: HTMLElement | null): ConsentOptions {
  const get = (name: string) => script?.getAttribute(`data-${name}`) || undefined;
  const preview = get("preview") === "on";
  const options: ConsentOptions = {
    projectKey: get("project"),
    apiHost: get("api-host"),
    collectHost: get("collect-host"),
    privacyPolicyUrl: get("privacy-url"),
    reloadOnWithdraw: get("reload-on-withdraw") === "true",
  };
  const theme = get("theme");
  if (theme === "auto" || theme === "light" || theme === "dark") options.theme = theme;
  const locale = get("locale");
  if (locale === "auto" || locale === "pl" || locale === "en") options.locale = locale;
  const position = get("position");
  if (
    position === "center" ||
    position === "bottom" ||
    position === "bottom-left" ||
    position === "bottom-right"
  ) {
    options.position = position;
  } else if (position === "bar") {
    // The slim bar is the full-width bottom banner in another dress (`bar.ts`).
    options.position = "bottom";
  }
  if (get("scope") === "project") options.scope = "project";
  const gcm = get("gcm");
  if (gcm === "on" || gcm === "off") options.gcm = gcm;
  const categories = get("categories");
  if (categories !== undefined) options.categories = parseCategoryList(categories);
  const config: Partial<ConsentConfig> = {};
  const accent = safeColor(get("accent"));
  if (accent) config.accentColor = accent;
  const equalButtons = get("equal-buttons");
  if (equalButtons === "true" || equalButtons === "false") config.equalButtons = equalButtons === "true";
  const branding = parseBranding(get("branding"));
  if (branding) config.branding = branding;
  if (preview) {
    options.preview = true;
    const services = parseServices(get("services"));
    if (services !== undefined) config.services = services;
  }
  if (Object.keys(config).length > 0) options.config = config;
  const title = get("title")?.trim();
  if (title) options.title = title;
  const description = get("description")?.trim();
  if (description) options.description = description;
  return options;
}

/** Starts the banner once per page, whatever number of tags include the script. */
export function init(script: HTMLElement | null): BitsnapConsentApi | undefined {
  try {
    if (typeof window === "undefined") return undefined;
    if (window.BitsnapConsent) return window.BitsnapConsent;
    if (script?.getAttribute("data-position") === "bar") {
      showAsBar(script.ownerDocument, script.getAttribute("data-short-description")?.trim() || undefined);
    }
    const api = createConsent(readScriptOptions(script));
    window.BitsnapConsent = api;
    return api;
  } catch {
    return undefined;
  }
}

if (typeof document !== "undefined") {
  init(document.currentScript as HTMLElement | null);
}
