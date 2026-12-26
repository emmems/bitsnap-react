import {
  buildShopSearchURL,
  fetchShopSearch,
  normalizeSearchQuery,
  safeSearchHref,
  sendShopSearchClick,
  type ShopSearchAnswer,
  type ShopSearchCategory,
  type ShopSearchFailure,
  type ShopSearchKind,
  type ShopSearchProduct,
  type ShopSearchRequest,
  type ShopSearchResponse,
  type ShopSearchResult,
} from "./client";
import {
  filterGroupItems,
  usableGroupItems,
  type SearchGroup,
  type SearchGroupItem,
  type SearchGroupResult,
} from "./groups";

/** Wait after the last key, as the API asks. */
export const SEARCH_DEBOUNCE_MS = 200;
export const MIN_QUERY_LENGTH = 2;
/** `Retry-After` cannot be read cross-origin, so a fixed pause after a 429. */
const RATE_LIMIT_PAUSE_MS = 5_000;
/** The shop has no search: do not ask again with every key. */
const NOT_FOUND_PAUSE_MS = 60_000;
/** After this a server or an own group that never answers counts as failed. */
const TIMEOUT_MS = 10_000;

export type SearchLinkOptions = {
  /** Your own product page, e.g. `(p) => "/sklep/product/" + p.slug`. */
  productHref?: (product: ShopSearchProduct) => string | null | undefined;
  /** Your own category page. */
  categoryHref?: (category: ShopSearchCategory) => string | null | undefined;
  /**
   * Your router, e.g. `router.push`. Called with a path for a plain click or
   * Enter on a result of the same origin. New tabs and other sites stay with
   * the browser.
   */
  navigate?: (href: string) => void;
};

export type SearchEngineOptions = ShopSearchRequest &
  SearchLinkOptions & {
    /** Your own groups of results, shown also when Bitsnap does not answer. */
    groups?: readonly SearchGroup[];
    /** Text in the box at the start, for example `?q=` of a results page. */
    defaultQuery?: string;
  };

export type SearchStatus = "idle" | "loading" | "ready" | "error";

export type SearchState = {
  /** The text in the box, as typed. */
  query: string;
  /** Of the request to Bitsnap. `idle` below 2 characters. */
  status: SearchStatus;
  /** The server or an own group is still looking. */
  isLoading: boolean;
  /** The last answer. It stays while the next one loads, and goes on an error. */
  answer: ShopSearchAnswer | null;
  /** The query `answer` belongs to. */
  answerQuery: string;
  error: ShopSearchFailure | null;
  /** Own groups that have something to show. */
  groups: SearchGroupResult[];
};

export type SearchTarget = ShopSearchResult | SearchGroupItem;

type ClickEvent = Pick<
  MouseEvent,
  "type" | "button" | "detail" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "defaultPrevented" | "preventDefault"
> & { currentTarget: EventTarget | null };

type Run = { query: string; abort: AbortController; server: boolean; pending: Set<string> };

const IDLE = { status: "idle", isLoading: false, answer: null, answerQuery: "", error: null, groups: [] } as const;

/** Opens a link of this page: through the router when it can, else as the browser would. */
export function openSearchHref(href: string, navigate?: (href: string) => void): void {
  const url = new URL(href, location.href);
  if (navigate && url.origin === location.origin) navigate(url.pathname + url.search + url.hash);
  else location.assign(url.href);
}

/**
 * The data work of the shop search, without a framework: waits for the buyer to
 * stop typing, asks Bitsnap and the own groups, drops late answers, survives
 * every failure, builds the links and counts the clicks. The React hook and the
 * widget (component and script embed) are adapters over it.
 */
export function createSearchEngine(initial: SearchEngineOptions) {
  let options = initial;
  let state: SearchState = { ...IDLE, groups: [], query: initial.defaultQuery ?? "" };
  const listeners = new Set<() => void>();
  let run: Run | null = null;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let resume: ReturnType<typeof setTimeout> | undefined;
  /** No requests to this shop until then, and what to show meanwhile. */
  let paused: { until: number; projectID: string; error: ShopSearchFailure } | null = null;
  /** Items of each group; kept while the next ones load, so the list does not jump. */
  let found = new Map<string, SearchGroupItem[]>();

  function set(change: Partial<SearchState>) {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  }

  const visibleGroups = () =>
    (options.groups ?? []).flatMap(({ id, title }) => {
      const items = found.get(id);
      return items?.length ? [{ id, title, items }] : [];
    });
  const isLoading = () => !!run && (run.server || run.pending.size > 0);

  function halt() {
    clearTimeout(debounce);
    clearTimeout(timeout);
    clearTimeout(resume);
    run?.abort.abort();
    run = null;
  }

  function searchGroup(current: Run, group: SearchGroup) {
    const { id, items: source, limit } = group;
    const done = (items: unknown) => {
      found.set(id, usableGroupItems(items, limit));
      current.pending.delete(id);
    };
    if (typeof source !== "function") {
      done(filterGroupItems(source ?? [], current.query));
      return;
    }
    const settle = (items: unknown) => {
      if (run !== current || !current.pending.has(id)) return;
      done(items);
      set({ groups: visibleGroups(), isLoading: isLoading() });
    };
    try {
      const result = source(current.query, current.abort.signal);
      if (Array.isArray(result)) return done(result);
      current.pending.add(id);
      Promise.resolve(result).then(settle, () => settle([]));
    } catch {
      done([]);
    }
  }

  function settleServer(current: Run, response: ShopSearchResponse) {
    if (run !== current || !current.server) return;
    current.server = false;
    if (response.ok) {
      paused = null;
      set({ status: "ready", answer: response.answer, answerQuery: current.query, error: null, isLoading: isLoading() });
      return;
    }
    const { error } = response;
    if (error.status === 429 || error.status === 404) {
      const pause = error.status === 429 ? RATE_LIMIT_PAUSE_MS : NOT_FOUND_PAUSE_MS;
      paused = { until: Date.now() + pause, projectID: options.projectID, error };
    }
    fail(error);
  }

  function fail(error: ShopSearchFailure) {
    set({ status: "error", error, answer: null, answerQuery: "", isLoading: isLoading() });
    // Only a 429 passes by itself: ask again with whatever is in the box then.
    if (error.status === 429 && paused) {
      clearTimeout(resume);
      resume = setTimeout(start, paused.until - Date.now());
    }
  }

  /** Searches now for the text in the box. */
  function start() {
    halt();
    const query = normalizeSearchQuery(state.query);
    if (query.length < MIN_QUERY_LENGTH) {
      found = new Map();
      if (state.status !== "idle" || state.groups.length > 0) set({ ...IDLE, groups: [] });
      return;
    }
    const current: Run = { query, abort: new AbortController(), server: true, pending: new Set() };
    run = current;
    const { groups = [] } = options;
    groups.forEach((group) => searchGroup(current, group));
    timeout = setTimeout(() => {
      if (!isLoading()) return;
      current.pending.forEach((id) => found.set(id, []));
      current.pending.clear();
      current.abort.abort();
      settleServer(current, { ok: false, error: { status: null, code: "network" } });
      set({ groups: visibleGroups(), isLoading: false });
    }, TIMEOUT_MS);

    if (paused && paused.until > Date.now() && paused.projectID === options.projectID) {
      current.server = false;
      set({ groups: visibleGroups() });
      fail(paused.error);
      return;
    }
    set({ status: "loading", isLoading: true, groups: visibleGroups() });
    void fetchShopSearch({ ...options, query }, current.abort.signal).then((response) =>
      settleServer(current, response),
    );
  }

  const isCurrent = () =>
    !!run && run.query === normalizeSearchQuery(state.query) && state.status !== "error" && state.status !== "idle";

  function setQuery(query: string, composing = false) {
    if (query !== state.query) set({ query });
    clearTimeout(debounce);
    // Half a word of an IME is no query. Android keyboards compose every word,
    // also a Polish one, so there the text is searched as it comes.
    if (composing && !/android/i.test(navigator.userAgent)) return;
    if (normalizeSearchQuery(query).length < MIN_QUERY_LENGTH) start();
    else if (!isCurrent()) debounce = setTimeout(start, SEARCH_DEBOUNCE_MS);
  }

  /** `links`: those of the render in progress, newer than the ones of `setOptions`. */
  function resolveHref(
    target: SearchTarget | string | null | undefined,
    links: SearchLinkOptions = options,
  ): string | null {
    if (target == null) return null;
    const base = state.answer?.baseUrl;
    if (typeof target === "string") return safeSearchHref(target, base);
    if ("href" in target) return safeSearchHref(target.href);
    const { productHref, categoryHref } = links;
    const own =
      "kind" in target &&
      (target.kind === "product"
        ? productHref?.(target)
        : target.kind === "category" && categoryHref?.(target));
    return (own && safeSearchHref(own)) || safeSearchHref(target.url, base);
  }

  function trackClick(target: SearchTarget) {
    const { answer, answerQuery } = state;
    if (!answer) return;
    for (const list of [answer.products, answer.categories, answer.pages, answer.ownResults]) {
      const position = (list as SearchTarget[]).indexOf(target);
      if (position < 0) continue;
      const kind: ShopSearchKind = "kind" in target ? target.kind : "own_result";
      sendShopSearchClick(options, { query: answerQuery, position, kind });
    }
  }

  /** For `onClick` and `onAuxClick` of a result's link: counts it and gives it to the router. */
  function followLink(event: ClickEvent, target?: SearchTarget) {
    const middle = event.type === "auxclick";
    // `auxclick` is also the right button, which only opens a menu.
    if (event.defaultPrevented || (middle && event.button !== 1)) return;
    const plain = !middle && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
    // The second click of a double click opens nothing new.
    if (target && !(plain && event.detail > 1)) trackClick(target);
    const link = event.currentTarget as HTMLAnchorElement | null;
    if (!plain || !options.navigate || !link?.href || (link.target && link.target !== "_self")) return;
    if (new URL(link.href).origin !== location.origin) return;
    event.preventDefault();
    if (event.detail <= 1) openSearchHref(link.href, options.navigate);
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Safe to call on every render: only a change of what is asked searches again. */
    setOptions(next: SearchEngineOptions) {
      const previous = options;
      options = next;
      if (!run) return;
      const url = (value: SearchEngineOptions) => buildShopSearchURL({ ...value, query: "" });
      if (url(previous) !== url(next)) {
        start();
        return;
      }
      if (previous.groups === next.groups) return;
      // An inline `groups={[...]}` is new on every render: filter lists again,
      // but call a function only when its group is new.
      const current = run;
      const known = new Set(previous.groups?.map((group) => group.id));
      next.groups?.forEach((group) => {
        if (typeof group.items !== "function" || !known.has(group.id)) searchGroup(current, group);
      });
      const groups = visibleGroups();
      if (JSON.stringify(groups) !== JSON.stringify(state.groups)) set({ groups, isLoading: isLoading() });
    },
    setQuery,
    /** Skips the wait (Enter). Does nothing when the answer is already there. */
    searchNow() {
      if (!isCurrent()) start();
    },
    /** Asks again after an error, also when the shop had no search a moment ago. */
    retry() {
      if (paused?.error.status === 404) paused = null;
      start();
    },
    /** Stops the timers and requests. The text and the last answer stay. */
    stop() {
      halt();
      if (state.isLoading) set({ isLoading: false, status: state.answer ? "ready" : "idle" });
    },
    resolveHref,
    trackClick,
    followLink,
  };
}

export type SearchEngine = ReturnType<typeof createSearchEngine>;
