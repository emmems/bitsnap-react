import { SDK_VERSION } from "../version";
import {
  SHOP_SEARCH_KINDS,
  SHOP_SEARCH_SORT_KEYS,
  type ShopSearchKind,
  type ShopSearchSort,
} from "../components/search/client";
import { patch, vnode } from "../components/search/dom";
import { searchCSS } from "../components/search/styles";
import { renderSearch } from "../components/search/view";
import { createSearchWidget, type SearchMode, type SearchWidgetProps } from "../components/search/widget";

/** Options of the script embed: the props of `<ShopSearch>`. */
export type SearchEmbedOptions = Omit<SearchWidgetProps, "offset">;

export type SearchEmbedInstance = {
  /**
   * Merges over the options so far, for example `{ groups }`. `texts` merge by
   * text, `appearance` by token and by slot. `undefined` takes away a single
   * text, token, slot or plain option, not the whole of these objects.
   */
  update(options: Partial<SearchEmbedOptions>): void;
  /** Opens the overlay, or puts the cursor in the box. */
  open(): void;
  close(): void;
  /** Removes the search from the page. */
  destroy(): void;
};

export type BitsnapSearchApi = {
  /** Another search in an element of the page. The same element twice gives the same search. */
  mount(target: string | Element, options: SearchEmbedOptions): SearchEmbedInstance | null;
  /** Of the search of the script tag. */
  update(options: Partial<SearchEmbedOptions>): void;
  open(): void;
  close(): void;
  version: string;
};

export type BitsnapSearchQueueEntry =
  | ((search: BitsnapSearchApi) => void)
  | { [K in "mount" | "update" | "open" | "close"]: [K, ...Parameters<BitsnapSearchApi[K]>] }["mount" | "update" | "open" | "close"];

declare global {
  interface Window {
    BitsnapSearch?: BitsnapSearchApi;
    /** Calls made before the script loads: `(window.BitsnapSearchQueue ||= []).push(["open"])`. */
    BitsnapSearchQueue?: BitsnapSearchQueueEntry[];
  }
}

const MODES: readonly SearchMode[] = ["inline", "trigger", "overlay"];
let ids = 0;

/** `/sklep/product/{slug}` filled for one result. */
const template = (pattern: string) => (item: { id: string; slug: string }) =>
  pattern.replace(/\{(slug|id)\}/g, (_, key: "slug" | "id") => encodeURIComponent(item[key]));

/** `data-x`, `data-x="1"` and `"true"` are on, `"0"` and `"false"` are off. */
const flag = (value?: string) =>
  /^(1|true|)$/i.test(value ?? "-") ? true : /^(0|false)$/i.test(value ?? "-") ? false : undefined;

/** Reads the `data-*` attributes of the script tag. A value that makes no sense counts as absent. */
export function readSearchOptions(script: HTMLElement): SearchEmbedOptions {
  const { dataset } = script;
  const words = (value?: string) => value?.split(",").map((word) => word.trim()).filter(Boolean);
  const kinds = words(dataset.kinds)?.filter((kind): kind is ShopSearchKind =>
    (SHOP_SEARCH_KINDS as readonly string[]).includes(kind),
  );
  const limit = Number(dataset.limit);
  const { theme } = dataset;
  const lang = document.documentElement.lang;
  return {
    projectID: dataset.project ?? "",
    mode: MODES.find((mode) => mode === dataset.mode) ?? "inline",
    host: dataset.host,
    locale: dataset.locale || (/^(pl|en)\b/i.test(lang) ? lang : undefined),
    kinds,
    category: words(dataset.category),
    sort: SHOP_SEARCH_SORT_KEYS.find((sort: ShopSearchSort) => sort === dataset.sort),
    inStockOnly: flag(dataset.inStockOnly),
    limit: limit >= 1 ? Math.min(48, Math.floor(limit)) : undefined,
    answerCards: flag(dataset.answerCards),
    resultsHref: dataset.resultsHref,
    productHref: dataset.productHref ? template(dataset.productHref) : undefined,
    categoryHref: dataset.categoryHref ? template(dataset.categoryHref) : undefined,
    texts: dataset.placeholder ? { placeholder: dataset.placeholder } : undefined,
    appearance: {
      theme: theme === "dark" || theme === "auto" ? theme : "light",
      tokens: dataset.accent ? { accent: dataset.accent } : undefined,
    },
  };
}

const EDITING_KEYS = /^(Enter|Backspace|Delete|Arrow\w+|Home|End|Page\w+|Dead|Process|Unidentified)$/;

/**
 * Outside the Shadow DOM a key typed in the box seems to come from a plain
 * element, so shortcuts of the page ("/", "j", arrows of a gallery) would answer
 * to it. Shortcuts with Ctrl, Meta or Alt go through; letters typed with AltGr
 * or Option ("ł", "@") are text.
 */
function keepTyping(event: KeyboardEvent) {
  const { key, ctrlKey, metaKey, altKey } = event;
  // Autofill and password managers send key events without a key.
  if (typeof key !== "string") return;
  const [source] = event.composedPath();
  if ((source as Element).tagName !== "INPUT") return;
  const text = key.length === 1;
  const modified = ctrlKey || metaKey || altKey;
  const special = event.getModifierState("AltGraph") || (altKey && !ctrlKey && !metaKey && /[^a-z0-9]/i.test(key));
  if (event.isComposing || (modified ? text && special : text || EDITING_KEYS.test(key))) event.stopPropagation();
}

/** One search in a Shadow DOM inside `parent`. */
function createInstance(parent: Element, options: SearchEmbedOptions, nonce?: string): SearchEmbedInstance {
  const host = document.createElement("bitsnap-search");
  // Inline, so a rule of the page for every element (`* {}`) cannot reach it. The font is the page's.
  host.style.cssText = "all:initial;display:block;font-family:inherit;visibility:inherit";
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  if (nonce) style.nonce = nonce;
  style.textContent = searchCSS;
  const container = document.createElement("div");
  shadow.append(style, container);
  for (const type of ["keydown", "keypress", "keyup"] as const) host.addEventListener(type, keepTyping);
  parent.append(host);

  const id = `bitsnap-search-${++ids}`;
  const widget = createSearchWidget(options);
  let disconnect = () => {};
  const render = () => {
    patch(container, [renderSearch(vnode, widget, widget.getProps(), widget.getState(), id)]);
    widget.sync();
  };
  const connect = () => {
    disconnect();
    disconnect = widget.connect(container.firstElementChild as HTMLElement);
  };
  const unsubscribe = widget.subscribe(render);
  render();
  connect();
  return {
    update(change) {
      const { mode, texts, appearance } = widget.getProps();
      widget.setProps({
        ...widget.getProps(),
        ...change,
        texts: { ...texts, ...change.texts },
        appearance: {
          ...appearance,
          ...change.appearance,
          tokens: { ...appearance?.tokens, ...change.appearance?.tokens },
          elements: { ...appearance?.elements, ...change.appearance?.elements },
        },
      });
      render();
      if (change.mode && change.mode !== mode) connect();
    },
    open: () => widget.setOpen(true),
    close: () => widget.setOpen(false),
    destroy() {
      unsubscribe();
      disconnect();
      host.remove();
    },
  };
}

function createApi(nonce?: string): BitsnapSearchApi & { own?: SearchEmbedInstance } {
  const mounted = new Map<Element, SearchEmbedInstance>();
  return {
    version: SDK_VERSION,
    mount(target, options) {
      let element: Element | null = null;
      try {
        element = typeof target === "string" ? document.querySelector(target) : target;
      } catch {
        // Not a selector.
      }
      if (!element || !options?.projectID) return null;
      const existing = mounted.get(element);
      if (existing) return existing;
      const instance = createInstance(element, options, nonce);
      const place = element;
      const handle = {
        ...instance,
        destroy() {
          mounted.delete(place);
          instance.destroy();
        },
      };
      mounted.set(element, handle);
      return handle;
    },
    update(options) {
      this.own?.update(options);
    },
    open() {
      this.own?.open();
    },
    close() {
      this.own?.close();
    },
  };
}

/** A place for a search without `data-target`: where the tag stands, or a corner when it is in `<head>`. */
function defaultPlace(script: HTMLElement, options: SearchEmbedOptions): Element {
  const place = document.createElement("div");
  if (document.body.contains(script)) {
    script.after(place);
    return place;
  }
  options.mode = options.mode === "overlay" ? "overlay" : "trigger";
  const side = script.dataset.position === "bottom-right" ? "right" : "left";
  place.style.cssText = `position:fixed;bottom:calc(16px + env(safe-area-inset-bottom));${side}:16px;z-index:2147481000`;
  // A round button of its own, not part of a header.
  options.appearance = {
    ...options.appearance,
    tokens: { controlRadius: "50%", controlHeight: "52px", ...options.appearance?.tokens },
    elements: {
      trigger: { style: { background: "var(--bss-background)", boxShadow: "0 2px 4px rgb(0 0 0/.12),0 6px 16px rgb(0 0 0/.18)" } },
    },
  };
  document.body.append(place);
  return place;
}

/** Runs the calls made before the script loaded, then every later push at once. */
function drainQueue(api: BitsnapSearchApi) {
  const run = (entry: BitsnapSearchQueueEntry) => {
    try {
      if (typeof entry === "function") entry(api);
      else (api[entry[0]] as (...args: unknown[]) => unknown)(...entry.slice(1));
    } catch {
      // One bad entry must not stop the others.
    }
  };
  const queue = (window.BitsnapSearchQueue ??= []);
  queue.push = (...entries) => {
    entries.forEach(run);
    return 0;
  };
  queue.splice(0).forEach(run);
}

/** Starts the search of one script tag. A second copy of the script adds only what is not there yet. */
export function init(script: HTMLElement | null): void {
  if (!script?.dataset.project) return;
  const start = () => {
    try {
      const { target } = script.dataset;
      const first = !window.BitsnapSearch;
      if (!first && !target) return;
      const api: ReturnType<typeof createApi> = (window.BitsnapSearch ??= createApi(script.nonce || undefined));
      const options = readSearchOptions(script);
      const instance = api.mount(target || defaultPlace(script, options), options);
      if (!instance) console.warn(`BitsnapSearch: no element matches data-target="${target}"`);
      else if (first) api.own = instance;
      if (first) drainQueue(api);
    } catch {
      // The search must never break the shop's page.
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
}

if (typeof document !== "undefined") init(document.currentScript as HTMLElement | null);
