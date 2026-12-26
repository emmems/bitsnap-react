import { normalizeSearchQuery, safeSearchHref, type ShopSearchAnswerCard } from "./client";
import {
  createSearchEngine,
  MIN_QUERY_LENGTH,
  openSearchHref,
  type SearchEngineOptions,
  type SearchState,
  type SearchTarget,
} from "./engine";
import type { SearchAppearance } from "./appearance";
import { fillText, resolveSearchTexts, type SearchTexts } from "./texts";

export type SearchMode = "inline" | "trigger" | "overlay";

export type SearchWidgetProps = SearchEngineOptions & {
  /**
   * `inline` (default): a box with a dropdown. `trigger`: a button that opens
   * the overlay. `overlay`: only the overlay, opened with `open`.
   */
  mode?: SearchMode;
  /** The overlay is open. Omitted: the search keeps it itself. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Your page with all results: Enter and "see all results" go there. A string
   * gets `?q=`, a function gets the query. Without it Enter only searches.
   */
  resultsHref?: string | ((query: string) => string);
  /** Changes of single texts, over the Polish or English ones. */
  texts?: Partial<SearchTexts>;
  appearance?: SearchAppearance;
};

export type SearchWidgetState = {
  search: SearchState;
  /** The dropdown may show (it also needs a query of 2 characters). */
  popup: boolean;
  overlay: boolean;
  /** Key of the row chosen with the arrows. */
  active: string | null;
  /** What the live region says. */
  announcement: string;
};

export type SearchSection = { id: string; title: string; items: { key: string; target: SearchTarget }[] };

/** The groups of results in the order they are shown. */
export function searchSections({ answer, groups }: SearchState, texts: SearchTexts): SearchSection[] {
  const section = (id: string, title: string, targets: readonly SearchTarget[] = []): SearchSection => ({
    id,
    title,
    items: targets.map((target, index) => ({
      key: `${id}:${"id" in target ? target.id : `${index}:${"href" in target ? target.href : target.url}`}`,
      target,
    })),
  });
  return [
    section("products", texts.products, answer?.products),
    section("categories", texts.categories, answer?.categories),
    ...groups.map(({ id, title, items }) => section(`own-${id}`, title, items)),
    section("ownResults", texts.ownResults, answer?.ownResults),
    section("pages", texts.pages, answer?.pages),
  ].filter(({ items }) => items.length > 0);
}

export const cardTitle = (card: ShopSearchAnswerCard, texts: SearchTexts) => texts[`${card.type}Title`];

export function searchResultsHref(resultsHref: SearchWidgetProps["resultsHref"], query: string): string | null {
  const q = normalizeSearchQuery(query);
  if (!resultsHref || !q) return null;
  if (typeof resultsHref === "function") return safeSearchHref(resultsHref(q));
  const [, path = "", search = "", hash = ""] = /^([^?#]*)\??([^#]*)(.*)$/s.exec(resultsHref) ?? [];
  const params = new URLSearchParams(search);
  params.set("q", q);
  return safeSearchHref(`${path}?${params}${hash}`);
}

const ANNOUNCE_MS = 600;
const GUTTER = 8;
const SLOT = "data-bitsnap-search-slot";

/**
 * The search as a control, without a framework: the dropdown or the overlay,
 * the keyboard, the focus, the place on the screen and the live region, over
 * the engine. An adapter renders `renderSearch` into a root element, calls
 * `connect(root)` once it is on the page and `sync()` after every render.
 */
export function createSearchWidget(initial: SearchWidgetProps) {
  let props = initial;
  const engine = createSearchEngine(initial);
  let state: SearchWidgetState = {
    search: engine.getState(),
    popup: false,
    overlay: false,
    active: null,
    announcement: "",
  };
  const listeners = new Set<() => void>();
  let root: HTMLElement | null = null;
  let announceTimer: ReturnType<typeof setTimeout> | undefined;
  /** Undoes what the open overlay did to the page. */
  let releaseOverlay: (() => void) | null = null;

  const part = <T extends HTMLElement>(slot: string) => root?.querySelector<T>(`[${SLOT}=${slot}]`) ?? null;
  const input = () => part<HTMLInputElement>("input");
  const isOverlay = () => props.mode === "trigger" || props.mode === "overlay";
  const isOpen = () => (isOverlay() ? (props.open ?? state.overlay) : state.popup);

  function set(change: Partial<SearchWidgetState>) {
    if (Object.entries(change).every(([key, value]) => state[key as keyof SearchWidgetState] === value)) return;
    state = { ...state, ...change };
    engine.setActive(isOpen());
    listeners.forEach((listener) => listener());
  }

  engine.setActive(false);
  engine.subscribe(() => {
    const search = engine.getState();
    // New text starts the choice again; new results keep it.
    set(search.query === state.search.query ? { search } : { search, active: null });
    announceLater();
  });

  /** Says the outcome once typing and loading are over, not with every key. */
  function announceLater() {
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      const { search } = state;
      if (search.isLoading) return;
      set({ announcement: isOpen() && search.status !== "idle" ? summary(search) : "" });
    }, ANNOUNCE_MS);
  }

  function summary(search: SearchState): string {
    const texts = resolveSearchTexts(props.locale, props.texts);
    const query = search.answerQuery || normalizeSearchQuery(search.query);
    const count = searchSections(search, texts).reduce((sum, { items }) => sum + items.length, 0);
    const cards = search.answer?.answerCards.map((card) => cardTitle(card, texts)).join(", ");
    return [
      search.error && (search.error.status === 429 ? texts.rateLimited : texts.error),
      cards && fillText(texts.answersAnnouncement, { cards }),
      search.answer?.relaxedQuery && count > 0 && texts.similar,
      count > 0 && fillText(texts.resultsCount, { query, count }),
      !search.error && !cards && count === 0 && fillText(texts.noResults, { query }),
    ]
      .filter(Boolean)
      .join(" ");
  }

  function setPopup(popup: boolean) {
    // A box filled in advance (`defaultQuery`) searches when it is first opened.
    if (popup && normalizeSearchQuery(state.search.query).length >= MIN_QUERY_LENGTH) engine.searchNow();
    if (popup !== state.popup) announceLater();
    // Closed, it says nothing, so that the next opening is news to a screen reader again.
    set(popup ? { popup } : { popup, active: null, announcement: "" });
  }

  function setOpen(open: boolean) {
    if (!isOverlay()) {
      if (open) input()?.focus();
      setPopup(open);
      return;
    }
    if (open === isOpen()) return;
    // Now, not after a render: iOS shows the keyboard only for a focus inside the tap.
    if (props.open === undefined) {
      set({ overlay: open });
      syncOverlay();
    }
    props.onOpenChange?.(open);
  }

  function syncOverlay() {
    const dialog = part<HTMLDialogElement>("dialog");
    if (!dialog || !root) return;
    if (!isOpen()) {
      releaseOverlay?.();
      return;
    }
    if (releaseOverlay) return;
    const trigger = part("trigger");
    const before = (root.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null;
    const { style } = document.documentElement;
    const { overflow, paddingRight } = style;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    style.overflow = "hidden";
    // The page must not jump sideways when its scrollbar goes.
    if (scrollbar > 0) style.paddingRight = `${scrollbar}px`;
    releaseOverlay = () => {
      releaseOverlay = null;
      Object.assign(style, { overflow, paddingRight });
      if (dialog.close) dialog.close();
      else dialog.removeAttribute("open");
      // Safari does not focus a tapped button, so `before` may be the page.
      (trigger ?? before)?.focus?.();
      setPopup(false);
    };
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute("open", "");
    place();
    setPopup(true);
    input()?.focus();
    input()?.select();
  }

  /** Puts the dropdown under the box, inside the visible part of the screen. */
  function place() {
    if (!root) return;
    const view = window.visualViewport;
    const height = view?.height ?? window.innerHeight;
    const top = view?.offsetTop ?? 0;
    const dialog = part("dialog");
    if (dialog) {
      // A phone keyboard covers the page, only the visual viewport knows.
      dialog.style.setProperty("--bss-viewport-height", `${height}px`);
      dialog.style.setProperty("--bss-viewport-top", `${top}px`);
      return;
    }
    const panel = part("panel");
    const box = part("field")?.getBoundingClientRect();
    if (!panel || !box) return;
    const page = document.documentElement.clientWidth;
    panel.style.width = `min(${page - 2 * GUTTER}px, max(${box.width}px, var(--bss-panel-width)))`;
    const width = panel.offsetWidth;
    // Left edges in line; near the right edge of the screen the right ones.
    const left = box.left + width <= page - GUTTER ? box.left : Math.min(box.right, page - GUTTER) - width;
    const below = top + height - box.bottom - 2 * GUTTER;
    const above = box.top - top - 2 * GUTTER;
    const up = below < 220 && above > below;
    Object.assign(panel.style, {
      left: `${Math.max(GUTTER, left)}px`,
      top: up ? "auto" : `${box.bottom + 6}px`,
      bottom: up ? `${window.innerHeight - box.top + 6}px` : "auto",
      maxHeight: `${Math.max(120, Math.min(up ? above : below, 640))}px`,
    });
  }

  /** The top layer: no `overflow: hidden`, transform or z-index of a site header can cut the dropdown. */
  function syncPanel() {
    const panel = part("panel");
    if (!panel) return;
    try {
      if (panel.showPopover && !panel.matches(":popover-open")) panel.showPopover();
    } catch {
      // Without popover support the dropdown is a fixed box.
    }
    place();
  }

  const options = () => [...(root?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];

  /** The box is a stop too: past the last row the choice is empty and Enter is "all results". */
  function move(step: 1 | -1) {
    const rows = options();
    const stops = rows.length + 1;
    const at = rows.findIndex((row) => row.dataset.key === state.active);
    const row = rows[((at + 1 + step + stops) % stops) - 1];
    set({ active: row?.dataset.key ?? null });
    row?.scrollIntoView?.({ block: "nearest" });
  }

  function enter(event: KeyboardEvent) {
    const row = options().find((option) => option.dataset.key === state.active);
    if (row) {
      const { ctrlKey, metaKey, shiftKey } = event;
      // The link's own click: counted, routed or opened in a new tab as with the mouse.
      row.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, ctrlKey, metaKey, shiftKey }),
      );
      return;
    }
    const href = searchResultsHref(props.resultsHref, state.search.query);
    if (href) {
      engine.stop();
      close();
      openSearchHref(href, props.navigate);
      return;
    }
    engine.searchNow();
    setPopup(true);
    // Puts the phone keyboard away, so the results can be seen.
    if (window.matchMedia?.("(pointer:coarse)").matches) input()?.blur();
  }

  function close() {
    if (isOverlay()) setOpen(false);
    else setPopup(false);
  }

  function onKeyDown(event: KeyboardEvent) {
    // A key that picks a word in an IME is not for us.
    if (event.isComposing || event.keyCode === 229) return;
    const { key } = event;
    const inInput = event.target === input();
    if (key === "Escape") {
      if (isOverlay()) {
        if (!isOpen()) return;
        close();
      } else if (part("panel")) {
        input()?.focus();
        setPopup(false);
      } else if (inInput && state.search.query) {
        engine.setQuery("");
      } else return;
      event.preventDefault();
      event.stopPropagation();
    } else if (key === "Tab" && isOverlay()) {
      const stops = [
        ...(part("dialog")?.querySelectorAll<HTMLElement>("input,button,summary,a[href]:not([tabindex='-1'])") ?? []),
      ].filter((stop) => !stop.closest("details:not([open])") || stop.matches("summary"));
      const [from, to] = event.shiftKey ? [stops[0], stops.at(-1)] : [stops.at(-1), stops[0]];
      if (event.target !== from) return;
      event.preventDefault();
      to?.focus();
    } else if (!inInput || event.altKey) {
      return;
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      if (options().length > 0) move(key === "ArrowDown" ? 1 : -1);
      else setPopup(true);
    } else if (key === "Enter") {
      event.preventDefault();
      if (!event.repeat) enter(event);
    } else if (["Home", "End", "ArrowLeft", "ArrowRight"].includes(key)) {
      // The caret moves, so the choice goes back to the box.
      set({ active: null });
    }
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getProps: () => props,
    setProps(next: SearchWidgetProps) {
      props = next;
      engine.setOptions(next);
      engine.setActive(isOpen());
      syncOverlay();
    },
    /** Starts listening. Returns the end, after which it can connect again. */
    connect(element: HTMLElement) {
      root = element;
      const ending = new AbortController();
      const on = (target: EventTarget | null | undefined, type: string, listener: (event: never) => void) =>
        target?.addEventListener(type, listener as EventListener, { signal: ending.signal, capture: target !== root });
      on(root, "keydown", onKeyDown);
      on(root, "compositionend", (event: CompositionEvent) => {
        if (event.target === input()) engine.setQuery((event.target as HTMLInputElement).value);
      });
      /** The box with its icon and padding, without its button. */
      const inField = ({ target }: Event) =>
        !!part("field")?.contains(target as Node) && !(target as Element).closest("button");
      on(root, "mousedown", (event: MouseEvent) => {
        // The icon and the padding must not take the focus away from the box.
        if (inField(event) && event.target !== input()) event.preventDefault();
      });
      // A press opens the dropdown, a focus alone does not: it also comes back
      // after Escape and with the browser tab.
      on(root, "click", (event: MouseEvent) => {
        if (!inField(event)) return;
        input()?.focus();
        setPopup(true);
      });
      on(root, "focusout", (event: FocusEvent) => {
        // Without a target it is a tap on nothing or another window: a press outside closes it.
        if (event.relatedTarget && !root?.contains(event.relatedTarget as Node)) setPopup(false);
      });
      on(document, "pointerdown", (event: PointerEvent) => {
        const path = event.composedPath();
        if (!root || !path.includes(root)) setPopup(false);
        // Only the backdrop: everything else in the dialog has an element of its own.
        else if (path[0] === part("dialog")) close();
      });
      const dialog = part<HTMLDialogElement>("dialog");
      // The Back button or gesture on Android.
      on(dialog, "cancel", (event: Event) => {
        event.preventDefault();
        close();
      });
      // The browser may close a dialog on its own the second time it is asked. The
      // event comes late: a dialog that is open again (Strict Mode) is not closed.
      on(dialog, "close", () => {
        if (isOpen() && !dialog?.open) setOpen(false);
      });
      on(window, "resize", place);
      on(window, "scroll", place);
      on(window.visualViewport, "resize", place);
      on(window.visualViewport, "scroll", place);
      syncOverlay();
      return () => {
        ending.abort();
        engine.stop();
        releaseOverlay?.();
        clearTimeout(announceTimer);
        root = null;
      };
    },
    sync: syncPanel,
    setOpen,
    /** From the box: new text opens the dropdown. */
    type(value: string, composing: boolean) {
      engine.setQuery(value, composing);
      set({ popup: true });
    },
    clear() {
      engine.setQuery("");
      input()?.focus();
    },
    retry: engine.retry,
    resolveHref: engine.resolveHref,
    /** A click on a row. The search closes unless the result opens beside this page. */
    follow(event: Parameters<typeof engine.followLink>[0], target?: SearchTarget) {
      engine.followLink(event, target);
      const beside = event.type !== "click" || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
      // After the event: the browser still has to follow the link.
      if (!beside) setTimeout(close, 0);
    },
  };
}

export type SearchWidget = ReturnType<typeof createSearchWidget>;
