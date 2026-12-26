import { resolveSearchAppearance, type SearchSlotName } from "./appearance";
import type {
  ContactAnswerCard,
  DeliveryAnswerMethod,
  ShopSearchAnswerCard,
  ShopSearchPrice,
  ShopSearchProduct,
} from "./client";
import type { SearchTarget } from "./engine";
import { fillText, formatMinor, resolveSearchTexts, type SearchTextKey } from "./texts";
import { cardTitle, searchResultsHref, searchSections, type SearchWidget } from "./widget";

type Child<N> = N | string | null | undefined | false | 0;
export type SearchElementFactory<N> = (
  tag: string,
  props: Record<string, unknown> | null,
  ...children: Child<N>[]
) => N;

const ICONS = {
  search: ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z", "m16.2 16.2 4.3 4.3"],
  close: ["m6 6 12 12", "M18 6 6 18"],
  product: ["M4 5h16v14H4Z", "m4 16 4.5-4.5 4 4 3-3L20 17", "M15.5 9h.01"],
  category: ["M4 7V5h5l2 2h9v12H4V7Z"],
  page: ["M6 3h8l4 4v14H6Z", "M14 3v4h4", "M9.5 12h5", "M9.5 16h5"],
};

/** Parts without a public slot: their names may change. */
type InnerSlot =
  | "surface" | "live" | "bar" | "emptyTitle" | "emptyHelp" | "skeletonRow" | "skeletonBlock" | "itemBody"
  | "cardText" | "cardLinks" | "cardRow" | "cardRowNote" | "cardRowValue" | "more";

/** At most this many delivery methods before "more". */
const METHODS_SHOWN = 4;

/**
 * The whole markup, for any element factory: React's `createElement` or the
 * small one of the script embed. Pure: it reads the widget's state and writes
 * nothing.
 *
 * A combobox with a grouped listbox (WAI-ARIA APG). The focus stays in the box
 * and `aria-activedescendant` points at the chosen row. A row is one link with
 * plain content, so an option holds nothing interactive. Answer cards have
 * links of their own, so they stand before the listbox, where Tab reaches them.
 */
export function renderSearch<N>(
  h: SearchElementFactory<N>,
  widget: SearchWidget,
  props: ReturnType<SearchWidget["getProps"]>,
  state: ReturnType<SearchWidget["getState"]>,
  id: string,
  head?: N,
): N {
  const { mode = "inline", locale } = props;
  const { search, active } = state;
  const { answer, status, error } = search;
  const texts = resolveSearchTexts(locale, props.texts);
  const look = resolveSearchAppearance(props.appearance);
  const slot = (name: SearchSlotName | InnerSlot, own?: Record<string, unknown>) => ({
    "data-bitsnap-search-slot": name,
    style: look.elements[name as SearchSlotName]?.style,
    ...own,
  });
  const el = (
    tag: string,
    name: SearchSlotName | InnerSlot,
    own?: Record<string, unknown> | null,
    ...children: Child<N>[]
  ) => h(tag, slot(name, own ?? undefined), ...children);
  const icon = (name: keyof typeof ICONS) =>
    h(
      "svg",
      { "data-bitsnap-search-icon": name, viewBox: "0 0 24 24", "aria-hidden": "true" },
      ...ICONS[name].map((d) => h("path", { d })),
    );
  const money = (amount: number, currency: string) => formatMinor(amount, currency, locale);
  const plural = (key: string, count: number) =>
    fillText(texts[`${key}${count === 1 ? "One" : "Other"}` as SearchTextKey], { count });

  // ---- Rows ----

  const row = (key: string, index: number, target: SearchTarget) => {
    const href = widget.resolveHref(target, props);
    const kind = "kind" in target ? target.kind : null;
    const product = kind === "product" ? (target as ShopSearchProduct) : null;
    const imageUrl = "imageUrl" in target ? target.imageUrl : null;
    const chosen = key === active;
    return el(
      href ? "a" : "div",
      "item",
      {
        key,
        id: `${id}-option-${index}`,
        role: "option",
        "aria-selected": String(chosen),
        "aria-disabled": href ? undefined : "true",
        "data-key": key,
        "data-unavailable": product && !product.inStock ? "" : undefined,
        ...(href && {
          href,
          tabIndex: -1,
          onClick: (event: MouseEvent) => widget.follow(event, target),
          onAuxClick: (event: MouseEvent) => widget.follow(event, target),
        }),
      },
      el(
        "span",
        "itemImage",
        { "aria-hidden": "true", "data-tile": product ? "product" : kind === "category" || imageUrl ? "" : undefined },
        icon(product ? "product" : kind === "category" ? "category" : "page"),
        imageUrl &&
          h("img", {
            key: imageUrl,
            alt: "",
            loading: "lazy",
            decoding: "async",
            src: imageUrl,
            // The icon under a picture that does not load.
            onError: (event: Event) => {
              (event.currentTarget as HTMLElement).style.display = "none";
            },
          }),
      ),
      el(
        "span",
        "itemBody",
        null,
        el("span", "itemTitle", null, target.title),
        product ? meta(product) : target.snippet && el("span", "itemSnippet", null, target.snippet),
      ),
      product && price(product),
    );
  };

  const promotion = ({ quoteOnly, price }: ShopSearchProduct): ShopSearchPrice | null =>
    !quoteOnly && price?.compareAtMinor != null && price.compareAtMinor > price.amountMinor ? price : null;

  const price = (product: ShopSearchProduct) => {
    const { price: value, quoteOnly } = product;
    if (!value && !quoteOnly) return null;
    const amount = value && money(value.amountMinor, value.currency);
    return el(
      "span",
      "itemPrice",
      { "data-sale": promotion(product) ? "" : undefined },
      !amount ? texts.quote : value!.from ? fillText(texts.priceFrom, { price: amount }) : amount,
    );
  };

  const meta = (product: ShopSearchProduct) => {
    const lowest = promotion(product);
    const facts = [
      !product.inStock && texts.unavailable,
      product.isRecurring && texts.subscription,
      product.quoteOnly && product.price && texts.quote,
    ].filter(Boolean);
    if (facts.length === 0 && !lowest) return null;
    return el(
      "span",
      "itemMeta",
      null,
      facts.join(" · "),
      lowest && `${facts.length > 0 ? " · " : ""}${texts.lowestPriceCaption}: `,
      lowest && h("s", null, money(lowest.compareAtMinor!, lowest.currency)),
    );
  };

  // ---- Answer cards ----

  const link = (href: string | null, label: string) => href && el("a", "cardLink", { href }, label);
  const pageLink = (url: string | null, label: string) => link(widget.resolveHref(url, props), label);
  // Written into an address, so only what can be one.
  const mail = (email: string) =>
    link(/^[^\s@?&#%<>"]+@[^\s@?&#%<>"]+$/.test(email) ? `mailto:${email}` : null, email) || email;
  const call = (phone: string) => {
    const digits = phone.replace(/(?!^\s*\+)\D/g, "").trim();
    return link(digits.length > 4 ? `tel:${digits}` : null, phone) || phone;
  };
  const line = (...children: Child<N>[]) => el("div", "cardText", null, ...children);
  const links = (...children: Child<N>[]) =>
    children.some(Boolean) && el("div", "cardLinks", null, ...children);
  const named = (label: string, value: Child<N>) => value && line(`${label}: `, value);

  const days = ({ minDays: min, maxDays: max }: DeliveryAnswerMethod) => {
    if (min !== null && max !== null) return min === max ? plural("days", min) : fillText(texts.daysRange, { min, max });
    if (min !== null) return plural("daysFrom", min);
    return max !== null && plural("daysTo", max);
  };
  const method = (entry: DeliveryAnswerMethod) => {
    const cost = money(entry.priceMinor, entry.currency);
    const note = [
      days(entry),
      entry.freeOverMinor !== null &&
        fillText(texts.deliveryFreeOver, { price: money(entry.freeOverMinor, entry.currency) }),
    ].filter(Boolean);
    return el(
      "li",
      "cardRow",
      null,
      h("span", null, entry.name),
      el(
        "span",
        "cardRowValue",
        null,
        entry.from ? fillText(texts.priceFrom, { price: cost }) : entry.priceMinor === 0 ? texts.deliveryFree : cost,
      ),
      note.length > 0 && el("span", "cardRowNote", null, note.join(" · ")),
    );
  };
  const contact = ({ name, address, phone, email, contactUrl }: ContactAnswerCard) => [
    name && line(name),
    address && el("div", "cardText", { "data-muted": "" }, address),
    named(texts.phone, phone && call(phone)),
    named(texts.email, email && mail(email)),
    links(pageLink(contactUrl, texts.contactLink)),
  ];

  const cardBody = (card: ShopSearchAnswerCard): Child<N>[] => {
    switch (card.type) {
      case "returns": {
        const { windowDays, windowKind, complaints } = card;
        const sentence =
          windowKind === "physical"
            ? texts.returnsWindowPhysical
            : windowKind === "digital"
              ? texts.returnsWindowDigital
              : texts.returnsWindow;
        return [
          line(windowDays ? fillText(sentence, { days: plural("days", windowDays) }) : texts.returnsNoWindow),
          complaints &&
            line(
              `${texts.complaints}: `,
              complaints.email && mail(complaints.email),
              complaints.email && complaints.address && ", ",
              complaints.address,
            ),
          links(pageLink(card.returnsUrl, texts.returnsLink)),
        ];
      }
      case "delivery": {
        const more = card.methods.slice(METHODS_SHOWN);
        // One hidden row would take as much room as the button for it.
        const shown = more.length > 1 ? card.methods.slice(0, METHODS_SHOWN) : card.methods;
        return [
          h("ul", null, ...shown.map(method)),
          more.length > 1 &&
            h(
              "details",
              null,
              el("summary", "more", null, fillText(texts.deliveryMore, { count: more.length })),
              h("ul", null, ...more.map(method)),
            ),
        ];
      }
      case "legal":
        return [
          links(pageLink(card.termsUrl, texts.terms), pageLink(card.privacyUrl, texts.privacy)),
          card.seller &&
            el(
              "div",
              "cardText",
              { "data-muted": "" },
              `${texts.seller}: ${[card.seller.name, card.seller.address].filter(Boolean).join(", ")}`,
            ),
        ];
      case "contact":
        return contact(card);
    }
  };
  const card = (value: ShopSearchAnswerCard) => {
    const titleId = `${id}-${value.type}`;
    return el(
      "div",
      "card",
      { key: value.type, role: "group", "aria-labelledby": titleId },
      el("div", "cardTitle", { id: titleId }, cardTitle(value, texts)),
      ...cardBody(value),
    );
  };

  // ---- Results ----

  const sections = searchSections(search, texts);
  const cards = answer?.answerCards ?? [];
  const nothing = sections.length === 0 && cards.length === 0;
  const waiting = (status === "loading" && !answer) || (status === "ready" && search.isLoading && nothing);
  const empty = !!answer && nothing && !waiting;
  const allHref = empty || status === "idle" ? null : searchResultsHref(props.resultsHref, search.query);
  let count = 0;
  const activeIndex = [...sections.flatMap(({ items }) => items.map(({ key }) => key)), "all"].indexOf(active ?? "");

  const listbox = (sections.length > 0 || allHref) &&
    h(
      "div",
      { key: "list", id: `${id}-list`, role: "listbox", "aria-label": texts.results },
      ...sections.map((section, index) =>
        el(
          "div",
          "group",
          { key: section.id, role: "group", "aria-labelledby": `${id}-group-${index}` },
          el("div", "groupTitle", { id: `${id}-group-${index}`, role: "presentation" }, section.title),
          ...section.items.map(({ key, target }) => row(key, count++, target)),
        ),
      ),
      allHref &&
        el(
          "a",
          "allResults",
          {
            key: "all",
            id: `${id}-option-${count}`,
            role: "option",
            "aria-selected": String(active === "all"),
            "data-key": "all",
            href: allHref,
            tabIndex: -1,
            onClick: (event: MouseEvent) => widget.follow(event),
          },
          texts.allResults,
        ),
    );

  const results = () =>
    el(
      "div",
      "results",
      { "aria-busy": search.isLoading ? "true" : undefined },
      status === "idle" && el("div", "hint", { key: "hint" }, texts.hint),
      error &&
        el(
          "div",
          "notice",
          { key: "error" },
          h("span", null, error.status === 429 ? texts.rateLimited : texts.error),
          // Asking again helps only when the failure can pass.
          (error.status === null || error.status >= 500) &&
            el("button", "retryButton", { type: "button", onClick: widget.retry }, texts.retry),
        ),
      ...cards.map(card),
      answer?.relaxedQuery && !nothing && el("div", "notice", { key: "similar" }, texts.similar),
      empty &&
        el(
          "div",
          "empty",
          { key: "empty" },
          el("div", "emptyTitle", null, fillText(texts.noResults, { query: search.answerQuery })),
          el("div", "emptyHelp", null, texts.noResultsHelp),
        ),
      waiting &&
        el(
          "div",
          "skeleton",
          { key: "skeleton", "aria-hidden": "true" },
          ...[1, 2, 3].map(() => el("div", "skeletonRow", null, el("div", "skeletonBlock"), el("div", "skeletonBlock"))),
        ),
      listbox,
    );

  // ---- The control ----

  const overlay = mode !== "inline";
  const popup = state.popup && status !== "idle";
  const expanded = !!listbox && (overlay || popup);
  const box = el(
    "div",
    "field",
    { role: "search", "data-loading": search.isLoading ? "" : undefined },
    icon("search"),
    el("input", "input", {
      type: "text",
      role: "combobox",
      value: search.query,
      placeholder: texts.placeholder,
      "aria-label": texts.label,
      "aria-autocomplete": "list",
      "aria-expanded": String(expanded),
      "aria-controls": expanded ? `${id}-list` : undefined,
      "aria-activedescendant": expanded && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined,
      autoComplete: "off",
      autoCorrect: "off",
      autoCapitalize: "none",
      spellCheck: "false",
      inputMode: "search",
      enterKeyHint: "search",
      onChange: (event: { target: HTMLInputElement; nativeEvent?: Event }) =>
        widget.type(event.target.value, !!((event.nativeEvent ?? event) as InputEvent).isComposing),
    }),
    search.query &&
      el("button", "clearButton", { type: "button", "aria-label": texts.clear, onClick: widget.clear }, icon("close")),
  );

  // Beside the results, but inside the dialog: a modal one hides the rest of the page from screen readers.
  const live = el("div", "live", { key: "live", role: "status" }, state.announcement);
  return h(
    "div",
    {
      ...slot("root"),
      className: look.elements.root?.className,
      "data-bitsnap-search": "",
      "data-bitsnap-search-mode": mode,
      "data-bitsnap-search-theme": look.theme,
      style: { ...look.boundaryStyle, ...look.elements.root?.style },
    },
    head,
    el(
      "div",
      "surface",
      null,
      !overlay && box,
      // Before the dropdown, so it stays where it is when that comes and goes.
      !overlay && live,
      !overlay && popup && el("div", "panel", { key: "panel", popover: "manual" }, results()),
      mode === "trigger" &&
        el(
          "button",
          "trigger",
          {
            type: "button",
            "aria-label": texts.label,
            "aria-haspopup": "dialog",
            onClick: () => widget.setOpen(true),
          },
          icon("search"),
        ),
      overlay &&
        el(
          "dialog",
          "dialog",
          { "aria-label": texts.label },
          el(
            "div",
            "bar",
            null,
            box,
            el(
              "button",
              "closeButton",
              // A word, so it is not taken for the "clear" cross beside it.
              { type: "button", onClick: () => widget.setOpen(false) },
              texts.close,
            ),
          ),
          live,
          results(),
        ),
    ),
  );
}
