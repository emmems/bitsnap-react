import { createElement, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useIsomorphicLayoutEffect } from "../../lib/isomorphic-layout-effect";
import { searchCSS } from "./styles";
import { renderSearch, type SearchElementFactory } from "./view";
import { createSearchWidget, type SearchWidgetProps } from "./widget";

export type ShopSearchProps = Omit<SearchWidgetProps, "offset">;

/**
 * Search of a Bitsnap shop: a box with a dropdown, or an overlay. It asks
 * Bitsnap from the browser, shows products, categories, pages, answers about
 * the shop and your own groups. See `useShopSearch` for your own markup.
 */
export function ShopSearch(props: ShopSearchProps): ReactNode {
  const [widget] = useState(() => createSearchWidget(props));
  const state = useSyncExternalStore(widget.subscribe, widget.getState, widget.getState);
  const id = useId();
  const root = useRef<HTMLElement>(null);

  // Before `connect`, so the first search already has these props.
  useIsomorphicLayoutEffect(() => widget.setProps(props));
  useIsomorphicLayoutEffect(() => widget.sync());
  useEffect(() => widget.connect(root.current!), [widget, props.mode]);

  const h = createElement as unknown as SearchElementFactory<ReactNode>;
  const factory: SearchElementFactory<ReactNode> = (tag, own, ...children) =>
    h(tag, own && "data-bitsnap-search" in own ? { ...own, ref: root } : own, ...children);
  return renderSearch(factory, widget, props, state, id, createElement("style", null, searchCSS));
}
