/** `bitsnap-react/search`: the shop search as a component, a headless hook and plain functions. */
export { ShopSearch, type ShopSearchProps } from "../components/search/ShopSearch";
export {
  useShopSearch,
  type SearchLinkProps,
  type UseShopSearchOptions,
  type UseShopSearchResult,
} from "../components/search/useShopSearch";
export type { SearchLinkOptions, SearchState, SearchStatus, SearchTarget } from "../components/search/engine";
export type { SearchMode } from "../components/search/widget";
export type { SearchGroup, SearchGroupItem, SearchGroupResult, SearchGroupSource } from "../components/search/groups";
export {
  buildShopSearchURL,
  fetchShopSearch,
  parseShopSearchAnswer,
  safeSearchHref,
  sendShopSearchClick,
  SHOP_SEARCH_KINDS,
  SHOP_SEARCH_SORT_KEYS,
  type ContactAnswerCard,
  type DeliveryAnswerCard,
  type DeliveryAnswerMethod,
  type LegalAnswerCard,
  type ReturnsAnswerCard,
  type ShopSearchAnswer,
  type ShopSearchAnswerCard,
  type ShopSearchCategory,
  type ShopSearchClick,
  type ShopSearchFailure,
  type ShopSearchKind,
  type ShopSearchOwnResult,
  type ShopSearchPage,
  type ShopSearchPrice,
  type ShopSearchProduct,
  type ShopSearchRequest,
  type ShopSearchResponse,
  type ShopSearchResult,
  type ShopSearchSort,
} from "../components/search/client";
export {
  SEARCH_SLOT_NAMES,
  SEARCH_TOKEN_VARIABLES,
  type SearchAppearance,
  type SearchAppearanceElements,
  type SearchAppearanceTokens,
  type SearchSlotAppearance,
  type SearchSlotName,
  type SearchTheme,
  type SearchTokenName,
} from "../components/search/appearance";
export { resolveSearchTexts, type SearchTextKey, type SearchTexts } from "../components/search/texts";
