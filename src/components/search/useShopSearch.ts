import { useEffect, useState, useSyncExternalStore, type ChangeEvent, type CompositionEvent, type MouseEvent } from "react";
import { useIsomorphicLayoutEffect } from "../../lib/isomorphic-layout-effect";
import type { ShopSearchAnswerCard, ShopSearchCategory, ShopSearchOwnResult, ShopSearchPage, ShopSearchProduct } from "./client";
import {
  createSearchEngine,
  type SearchEngine,
  type SearchEngineOptions,
  type SearchState,
  type SearchTarget,
} from "./engine";

export type UseShopSearchOptions = SearchEngineOptions;

export type SearchLinkProps = {
  /** `undefined` for a result without an address: show it without a link. */
  href: string | undefined;
  onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
  onAuxClick: (event: MouseEvent<HTMLAnchorElement>) => void;
};

export type UseShopSearchResult = SearchState & {
  answerCards: ShopSearchAnswerCard[];
  products: ShopSearchProduct[];
  categories: ShopSearchCategory[];
  pages: ShopSearchPage[];
  ownResults: ShopSearchOwnResult[];
  totalCount: number;
  relaxedQuery: boolean;
  /** Sets the text and searches after a pause in typing. */
  setQuery: (query: string) => void;
  /** Searches at once, for example on Enter. */
  searchNow: () => void;
  /**
   * Asks again after an error. Offer it only when `error.status !== 429`: in the
   * pause after a 429 it does nothing, and the search asks again by itself.
   */
  retry: () => void;
  /** Spread on your `<input>`. It also waits for the end of an IME composition. */
  inputProps: {
    value: string;
    onChange: (event: ChangeEvent<HTMLInputElement>) => void;
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => void;
  };
  /** Spread on the `<a>` of a result: its address, the click count and your router. */
  getLinkProps: (result: SearchTarget) => SearchLinkProps;
  /** Safe link of a result, a group item, or an address from an answer card. `null`: there is none. */
  resolveHref: (target: SearchTarget | string | null | undefined) => string | null;
  /** Counts a click on a result, when you do not use `getLinkProps`. */
  trackClick: SearchEngine["trackClick"];
};

/** The data work of the shop search for your own markup. Nothing is fetched on the server. */
export function useShopSearch(options: UseShopSearchOptions): UseShopSearchResult {
  const [engine] = useState(() => createSearchEngine(options));
  const state = useSyncExternalStore(engine.subscribe, engine.getState, engine.getState);

  useIsomorphicLayoutEffect(() => engine.setOptions(options));
  useEffect(() => {
    // `defaultQuery`: a results page shows its results at once.
    engine.searchNow();
    return engine.stop;
  }, [engine]);

  const { answer } = state;
  const resolveHref: UseShopSearchResult["resolveHref"] = (target) => engine.resolveHref(target, options);
  return {
    ...state,
    answerCards: answer?.answerCards ?? [],
    products: answer?.products ?? [],
    categories: answer?.categories ?? [],
    pages: answer?.pages ?? [],
    ownResults: answer?.ownResults ?? [],
    totalCount: answer?.totalCount ?? 0,
    relaxedQuery: answer?.relaxedQuery ?? false,
    setQuery: engine.setQuery,
    searchNow: engine.searchNow,
    retry: engine.retry,
    inputProps: {
      value: state.query,
      onChange: (event) => engine.setQuery(event.target.value, !!(event.nativeEvent as InputEvent).isComposing),
      onCompositionEnd: (event) => engine.setQuery(event.currentTarget.value),
    },
    getLinkProps: (result) => ({
      href: resolveHref(result) ?? undefined,
      onClick: (event) => engine.followLink(event, result),
      onAuxClick: (event) => engine.followLink(event, result),
    }),
    resolveHref,
    trackClick: engine.trackClick,
  };
}
