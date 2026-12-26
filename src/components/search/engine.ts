import {
  buildShopSearchURL,
  fetchShopSearch,
  normalizeSearchQuery,
  resolveSearchHost,
  safeSearchHref,
  sendShopSearchClick,
  serverPosition,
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
/**
 * `Retry-After` cannot be read cross-origin, so after a 429 the pause grows with
 * every further one: 5, 10, 20, 40, then 48 s. Up to a quarter more, or all
 * the open tabs behind one address would ask again together.
 */
const rateLimitPause = (strikes: number) => Math.min(48_000, 5_000 * 2 ** strikes) * (1 + Math.random() / 4);
/** The shop has no search: do not ask again with every key. */
const NOT_FOUND_PAUSE_MS = 60_000;
/** After this a server or an own group that never answers counts as failed. */
const TIMEOUT_MS = 10_000;

export type SearchLinkOptions = {
  /**
   * Your own product page, e.g. `(p) => "/sklep/product/" + p.slug`. `null`: show
   * this product without a link. `undefined`: its address on Bitsnap.
   */
  productHref?: (product: ShopSearchProduct) => string | null | undefined;
  /** Your own category page, with `null` and `undefined` as in `productHref`. */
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
  let paused: { until: number; shop: string; error: ShopSearchFailure } | null = null;
  /** 429 answers in a row. */
  let strikes = 0;
  /** Somebody looks at the results. Only the widget knows better than "always". */
  let active = true;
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
  const shopOf = ({ projectID, host }: SearchEngineOptions) => `${resolveSearchHost(host)} ${projectID}`;
  const isPaused = () => !!paused && paused.until > Date.now() && paused.shop === shopOf(options);

  /** After a 429: asks again when the pause is over, the results are open and the tab is seen. */
  function tryResume() {
    if (state.status !== "error" || state.error?.status !== 429 || !paused) return;
    clearTimeout(resume);
    if (isPaused()) resume = setTimeout(tryResume, paused.until - Date.now());
    else if (active && !document.hidden) start();
  }

  function halt() {
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", tryResume);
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
      strikes = 0;
      set({ status: "ready", answer: response.answer, answerQuery: current.query, error: null, isLoading: isLoading() });
      return;
    }
    const { error } = response;
    if (error.status === 429 || error.status === 404) {
      const pause = error.status === 429 ? rateLimitPause(strikes++) : NOT_FOUND_PAUSE_MS;
      paused = { until: Date.now() + pause, shop: shopOf(options), error };
    }
    fail(error);
  }

  function fail(error: ShopSearchFailure) {
    set({ status: "error", error, answer: null, answerQuery: "", isLoading: isLoading() });
    // Only a 429 passes by itself: ask again with whatever is in the box then.
    if (error.status === 429) {
      document.addEventListener("visibilitychange", tryResume);
      tryResume();
    }
  }

  function limitWait(current: Run) {
    clearTimeout(timeout);
    timeout = setTimeout(() => {
      if (!isLoading()) return;
      current.pending.forEach((id) => found.set(id, []));
      current.pending.clear();
      current.abort.abort();
      settleServer(current, { ok: false, error: { status: null, code: "network" } });
      set({ groups: visibleGroups(), isLoading: false });
    }, TIMEOUT_MS);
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
    limitWait(current);

    if (paused && isPaused()) {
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

  /** The question in the box is answered or being answered. In a pause the error is the answer. */
  const isCurrent = () =>
    !!run &&
    run.query === normalizeSearchQuery(state.query) &&
    state.status !== "idle" &&
    (state.status !== "error" || isPaused());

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
    let own: string | null | undefined;
    if ("kind" in target && target.kind === "product") own = productHref?.(target);
    if ("kind" in target && target.kind === "category") own = categoryHref?.(target);
    return own === undefined ? safeSearchHref(target.url, base) : safeSearchHref(own);
  }

  function trackClick(target: SearchTarget) {
    const { answer, answerQuery } = state;
    if (!answer) return;
    for (const list of [answer.products, answer.categories, answer.pages, answer.ownResults]) {
      const index = (list as SearchTarget[]).indexOf(target);
      if (index < 0) continue;
      const position = serverPosition(target) ?? index;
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
      if (shopOf(previous) !== shopOf(next) && state.status !== "idle") {
        // The results of another shop: gone at once, and no click on them counts for this one.
        set({ status: "idle", answer: null, answerQuery: "", error: null });
      }
      if (!run) return;
      const url = (value: SearchEngineOptions) => buildShopSearchURL({ ...value, query: "" });
      if (url(previous) !== url(next)) {
        start();
        return;
      }
      if (previous.groups === next.groups) return;
      // An inline `groups={[...]}` is new on every render: filter lists again,
      // but call a function only when its group had none before.
      const current = run;
      const asked = new Set(previous.groups?.flatMap(({ id, items }) => (typeof items === "function" ? [id] : [])));
      const waiting = current.pending.size;
      next.groups?.forEach((group) => {
        if (typeof group.items !== "function" || !asked.has(group.id)) searchGroup(current, group);
      });
      if (current.pending.size > waiting) limitWait(current);
      const groups = visibleGroups();
      if (isLoading() !== state.isLoading || JSON.stringify(groups) !== JSON.stringify(state.groups)) {
        set({ groups, isLoading: isLoading() });
      }
    },
    setQuery,
    /** Skips the wait (Enter). Does nothing when the answer is already there. */
    searchNow() {
      if (!isCurrent()) start();
    },
    /**
     * Asks again after an error, also when the shop had no search a moment ago.
     * In the pause after a 429 it does nothing: the search then asks by itself.
     */
    retry() {
      if (paused?.error.status === 404) paused = null;
      if (!isPaused()) start();
    },
    /** Nobody looks at the results: a pause after a 429 then ends without a request. */
    setActive(next: boolean) {
      if (next === active) return;
      active = next;
      if (active) tryResume();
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
