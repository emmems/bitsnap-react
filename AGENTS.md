# Integrate bitsnap-react

`bitsnap-react` provides checkout, Apple Pay, returns and the customer panel.
Use a Next.js client component or an Astro React island. Use `bitsnap-js` on the
server for products, secret checkout operations and webhooks.

## Install and configure

```sh
npm install bitsnap-js bitsnap-react
# Astro also needs @astrojs/react: npx astro add react
```

Use these application env names; the SDK does not load them:

- `BITSNAP_PROJECT_ID`: public. Pass it from the server as `projectID`.
  If using a public env var, only the project ID may use `NEXT_PUBLIC_`/`PUBLIC_`.
- `BITSNAP_API_KEY`: secret, server-only. Never `NEXT_PUBLIC_*`/`PUBLIC_*`.
- `BITSNAP_WEBHOOK_SECRET`: separate webhook secret, also server-only.

Store secrets in ignored `.env.local` (Next.js), `.env` (Astro) or deployment
server variables. Normal checkout needs no API key. Never pass keys in props,
HTML, browser checkout calls or agent chat.

## Minimal checkout

```tsx
"use client";

import { Bitsnap, BitsnapCheckout, setProjectID } from "bitsnap-react";
import "bitsnap-react/dist/index.css";

type Product = { id: string; name: string };

export default function Checkout({ projectID, products }: {
  projectID: string;
  products: Product[];
}) {
  async function buy(id: string) {
    setProjectID(projectID);
    const error = await Bitsnap.addProductToCart(id, 1);
    if (error) {
      alert("Could not add this product. Try again.");
      return;
    }
    Bitsnap.showCart();
  }

  return (
    <>
      {products.map((product) => (
        <button key={product.id} onClick={() => buy(product.id)}>
          Buy {product.name}
        </button>
      ))}
      <BitsnapCheckout projectID={projectID} locale="pl" />
    </>
  );
}
```

Fetch products with `BitsnapBackend` on the server and pass only public fields.
Import the exported CSS. Configure the project before calling cart methods.
`presentation="dialog"` opens the cart as a centred dialog (bottom sheet on phones).
For a page that needs only the cart, import from `bitsnap-react/cart` and
`bitsnap-react/cart/cart.css` instead of `bitsnap-react` and `bitsnap-react/dist/index.css`
(smaller bundle; same cart and same `Bitsnap` API; `dist/index.css` already contains `cart.css`).
For Astro, omit `"use client"`, and mount with `client:load` or `client:visible`.

## Other components

- `InPostPayButton` and `RevolutPayButton` are express checkout buttons for the
  cart-aware express API. Inside `<BitsnapCheckout>` they render in the express
  area automatically; on custom pages mount them directly. They render nothing
  unless the backend reports the provider as available, and they only load the
  provider script in the browser (never during server rendering).
  - `InPostPayButton` takes the SDK cart by default, or `items` for a custom
    cart, or `productId` + `quantity` on a product page (the first click adds
    the product to the Bitsnap cart and binds it). `bindingPlace` maps to the
    official widget `binding_place` (`PRODUCT_CARD`, `BASKET_SUMMARY`,
    `CHECKOUT_PAGE`, ...).
  - `RevolutPayButton` mounts the official Revolut Pay button; the order is
    created by Bitsnap (`revolut/start`) and the cart is cleaned only after
    `revolut/status` reports `completed` (webhook-confirmed), never on the
    browser `success` event.
  - Both accept optional `projectID` (otherwise call `setProjectID` first),
    `locale`, `texts`, `appearance`, `host`, `items`, `className`, `style` and
    `analytics`.
- `ApplePayButton` requires `items` with `id`, `name`, `price` (minor units) and
  `quantity`. It has no `projectID` prop. Call `setProjectID(projectID)` on the
  client before mounting. Use an effect and a ready flag for standalone buttons.
  Configure Apple Pay and test on an eligible device over HTTPS.
- `BitsnapReturns` takes `projectID` and optional `locale`, `appearance`, `texts`.
- `ShopTestimonials` (since 1.43.0, `bitsnap-react` or `bitsnap-react/catalog`)
  shows the shop's published reviews. It takes `projectID` and optional `host`,
  `locale`, `limit`, `productID`, `rating`, `appearance`, `texts` and
  `initialData`: fetch the first page on the server with
  `fetchShopTestimonials({ projectID, host, limit, offset: 0 })` and pass it,
  so the reviews are in the HTML with no browser request. Import
  `bitsnap-react/testimonials.css` (or `dist/index.css`, which contains it).
- `GoogleReviews` (since 1.44.0, `bitsnap-react` or `bitsnap-react/catalog`)
  shows the shop's Google reviews in a separate block attributed to Google. It
  takes `projectID` and optional `host`, `limit` (1-50), `showReplies`, `locale`,
  `appearance`, `texts` and `initialData` (from `fetchGoogleReviews`, may be
  `null`). It renders nothing when there is nothing to show. Never mix it with
  `ShopTestimonials`, never merge the averages, and add no schema.org markup
  for it. Import `bitsnap-react/google-reviews.css` (or `dist/index.css`).
- `ShopSearch` (since 1.58.0, `bitsnap-react/search`) is a search box for products,
  categories, pages and answers about the shop, with your own links, router and
  groups of results. See [Shop search](#shop-search-bitsnap-reactsearch-since-1580).
- `Product3DViewer` (`bitsnap-react/viewer3d`, ESM only) takes `projectID`,
  `productId`, optional `variantId`; it needs `three`, `@react-three/fiber` and
  `@react-three/drei` installed. Never import it from the main entry.
- For the panel, configure `setProjectID` and `setLoginURL("/panel/login")` on
  the client before mounting `<PanelProvider><Panel /></PanelProvider>`.
  Mount `<PanelProvider><PanelLogin /></PanelProvider>` at that login URL.
  Keep "login" in that address; for another one (`/moje-konto/logowanie`) also call
  `setPanelURL` with the panel's address (since 1.60.0). Code: `src/panel/login-page.ts`.
  `PanelLogin` takes optional `locale` (`"en"`; Polish by default) and `texts`.
  Since 1.34.0 it sends the shop's project id at login, so the buyer token is
  scoped to that shop (the all-shops panel sends none). Its security check is
  framed from the panel origin the server reports at `GET <host>/api/panel-origin`
  (the API host when the server has none); the widget's message is accepted from
  that origin only. Code: `src/captcha/panel-origin.ts`.
- Since 1.60.0 `PanelLogin` shows "Continue with Google / Apple / Facebook" (since
  1.61.0 as a row of icons) for the providers the server lists (`socialLogin={false}` turns it off). It needs
  `setProjectID` and the site's `https` address, without a path, in the project
  settings, and never shows on `localhost`. Do not add a provider's script or
  your own button. Never put `rel="noreferrer"` on the links and never drop the
  query on the login route (`bs_auth` comes back there). The links always stand
  above the form. The form never moves: `LINKS_ROOM` in `PanelLogin.tsx` keeps their
  height while they are awaited, so change it together with the row and the divider.
  Code: `src/panel/social-login/`.
- Since 1.41.0 the all-shops panel's "Konto" screen lets the buyer change their
  e-mail address (new address, then a 6-digit code sent to it). It needs a
  session minted on the panel origin; shop panels only link to the all-shops
  panel. Code: `src/panel/components/PanelEmailChange.tsx`.
- Since 1.60.0 the same screen lists the buyer's connected Google, Apple and
  Facebook accounts and disconnects them. It is loaded only when the server lists
  one. A removal can end this very session; only the list read again tells.
  Code: `src/panel/connected-accounts/`.
- A call refused with `EMAIL_CODE_REQUIRED` (a session through a connected
  account) shows `SignInNotice` with a button that calls `signInWithCode` of
  `PanelPage`: it signs out and opens `codeLoginURL(loginURL)`. Do the same for a
  new action on the whole account, for example its deletion (not in the panel yet).
- The e-mail-code logins (`PanelLogin`, `BitsnapReturns`, notifications) show
  the shop logo from the shop settings above the form (Bitsnap's logo when the
  shop has none). `showLogo={false}` hides it; `logoUrl` / `logoDarkUrl`
  replace it (notifications: `showLoginLogo`, `projectLogo`).

## Avoid these mistakes

- The express buttons are hidden unless the backend's `availability` says the
  provider is available. Do not render your own InPost/Revolut button or call
  `inpost/start` / `revolut/start` from a click handler as a substitute: the
  SDK also owns the durable cart token, revision reconciliation and the
  server-confirmed payment cleanup.
- `RevolutPayButton`'s browser `success` event is not a payment. Only the
  `revolut/status` answer (`completed`, settled by the verified webhook) clears
  the purchased cart lines; do not show "paid" from the widget event.
- Do not clear the cart on cancel, failure or a closed popup. New products
  added while paying must survive the cleanup.
- InPost Pay runs one page-wide widget: mount one InPost button per page. A
  second project's button is refused instead of silently reusing the first
  shop's merchant client id.
- Neither checkout UI component has a test API key prop. For test purchases, use
  `Bitsnap.createCheckout(projectID, { items, apiKey, testMode: true })` from
  `bitsnap-js` on the server. Do not pass keys to React's `createCheckout`.
- `bitsnap-react`'s own `createCheckout` sends `apiKey` as an `Authorization:
  Bearer` header and is server-side only. Never call it from a client component,
  island or browser bundle. A normal checkout needs no key; omit `apiKey`.
- `bitsnap-react` does not export `handleWebhook`. Import it from `bitsnap-js`
  only in a server route. Pass `request.text()` unchanged, full URL and headers.
  Verify `X-Content-Signature` or `sig` before processing or fulfilment.
- In Next.js use a Node route at `app/api/bitsnap/webhook/route.ts`. In Astro use
  `src/pages/api/bitsnap/webhook.ts`, `prerender = false` and a Node adapter;
  check `output`. A static build alone cannot receive webhook POSTs.
- Check the error object returned by `addProductToCart`. Do not show a successful
  cart state when adding the item failed.
- Mount one cart per page/project. Project configuration is global.
- `<BitsnapCheckout analyticsTools>` (since 1.59.0) runs the analytics tools connected in the dashboard. Set it only
  when the site does not report to the same tool itself (own `gtag.js`, Google Tag Manager, a plugin), or every event
  counts twice. It needs a consent source: `<BitsnapConsent projectKey>` or the site's own tool through
  `setAnalyticsConsent`. Report `product_viewed` from the product page with `reportShopEvent` (`bitsnap-react/analytics`).

## Verify

1. Configure a test gateway and make a test purchase with a project API key used
   for server test checkout. Current keys have no distinct test/live prefix.
2. Confirm a Test webhook arrives and HMAC verifies. Reject tampered bodies and
   wrong projects. Deduplicate events and separate test/production fulfilment.
3. Build and grep actual secret values in the client output and source maps.
   Set nonempty variables privately; quiet grep avoids printing keys.

```sh
grep -rFq -- "$BITSNAP_API_KEY" .next/static
grep -rFq -- "$BITSNAP_WEBHOOK_SECRET" .next/static
# Astro with Node: use dist/client/_astro instead of .next/static.
```

Exit 0 means a leak, 1 means no match, 2 means a search error. Check the adapter's
client output path. Fix leaks and rotate exposed keys before deploying.

## Full recipes

- [Next.js](https://docs.bitsnap.pl/en/guides/nextjs/)
- [Astro](https://docs.bitsnap.pl/en/guides/astro/)
- [SDK reference](https://docs.bitsnap.pl/en/reference/example/)
- [MCP](https://docs.bitsnap.pl/en/guides/mcp/)
- [bitsnap-integrate skill](https://docs.bitsnap.pl/skills/bitsnap-integrate/SKILL.md)

## Internals (for contributors)

## Product list (`ProductList`, `useProducts`, `useCategories`, `fetchCategories`)

Renders a shop's product catalog. Used by the Bitsnap custom-domain home page
and meant for embedding on merchants' own sites. Import from `bitsnap-react` or
from `bitsnap-react/catalog` (list and hooks only; the checkout is loaded lazily
on the first "Add to cart" click). Load `bitsnap-react/dist/index.css` once.

Minimal embed:

```tsx
import { ProductList } from "bitsnap-react/catalog";
import "bitsnap-react/dist/index.css";

export function Shop() {
  return (
    <ProductList
      projectID="PROJECT_ID"
      locale="pl-PL"
      productHref={(p) => `https://shop.example.com/p/${p.uniqueSlug}`}
      onAddToCart={(p) => myCart.add(p.cartItemId ?? p.id)} // optional, default is Bitsnap.addProductToCart
    />
  );
}
```

Rules:

- Endpoint: `GET {host}/api/integrations/{projectID}/public-commerce/product-list?limit&offset&locale&search&category&sort`
  (`limit` default 24, max 48; `category` comma-separated slugs, max 10; `sort`
  one of `PRODUCT_SORT_KEYS`: `manual`, `newest`, `updated`, `name_asc`,
  `name_desc`, `price_asc`, `price_desc`, `bestselling`). `host` defaults to
  `https://bitsnap.pl`.
- Categories endpoint: `GET {host}/api/integrations/{projectID}/public-commerce/categories`
  (`fetchCategories`, `useCategories`). Returns `{ items: [{ id, slug, name, description, defaultSort, productCount, imageUrl, descriptionHtml }] }`.
- Categories & sorting (since 1.37.0): `category` (`string | readonly string[]`)
  and `sort` (`ProductSortKey`) filter and sort `useProducts` and `ProductList`
  (changes reset to page 1; omitted `sort` lets a single category's default or
  the shop default apply). `showCategoryFilter` and `showSort` are opt-in (off
  by default) and render accessible chips (`role="group"` + `aria-pressed`,
  hidden when the shop has no visible categories) and a labeled `<select>`, with
  optional `initialCategories`, `onCategoryChange` and `onSortChange`.
  `fetchProductList` sanitizes `item.categories` defensively.
- Category icons & intros (since 1.38.0): categories carry `imageUrl` (https
  or `null`) and `descriptionHtml` (`null` when an older server omits them).
  Chips show the icon (`categoryIcon` slot, `categoryIconSize` token, capped
  at 1.75rem); a chip without one keeps the 1.37.0 markup. With exactly one
  category shown and `showCategoryDescription` (default true), the
  description renders above the grid as `.bitsnap-products__intro`, through
  `sanitizeCategoryHtml` (`rich-text.ts`, a DOM allow-list; never add
  DOMPurify to the catalog) and only after mount, so never in server HTML.
  The intro follows the category of the products on screen, not the chip
  just clicked. Tests: `category-media.test.tsx`.
- Badges (since 1.39.0): optional `badges` (`{ key, label, tone, kind }`,
  server-localised, unknown tone → `neutral`) render as a top-left stack
  (`badges`/`badgeItem` slots, `badges.ts`) only when present; without them
  the status chip keeps its 1.38 DOM. `sale` is never drawn without the
  struck `compareAtPrice`, and every discounted card shows the
  `lowestPriceCaption` (Omnibus), read once by screen readers before the
  struck price (the visible caption is `aria-hidden`). Tone defaults live in
  `PRODUCT_LIST_BADGE_TONE_PRESETS` (internal, not exported; values in the
  README) and as per-theme CSS fallbacks, not in the theme presets. Tests:
  `badges.test.tsx` (incl. WCAG contrast).
- Prices are minor units (grosze, cents).
- Pass `initialData` (`{ items, totalCount }`, the first page) to render the
  products in the server HTML. Without it the server renders a skeleton and the
  browser fetches.
- `productHref` defaults to the relative `/p/{uniqueSlug}`. On any site other
  than the shop's own domain, return the full URL.
- CORS: the embedding site's domain must be in the project's site, success or
  cancel URLs, or in the allowed domains. Otherwise the browser blocks the
  request. Custom domains need nothing.
- Add to cart: products with `addToCart: true` get a button calling
  `onAddToCart(product)`, or by default `Bitsnap.addProductToCart(id, 1)` and
  then `Bitsnap.showCart()` (mount `BitsnapCheckout` on the page). It adds
  `cartItemId ?? id` (the variant ID for single-variant products). The default
  action sets the cart's global project ID/host from the list props only when
  the page has not set them; if the page cart belongs to another project or
  host it changes nothing, warns and shows the error state, so such a page
  must pass `onAddToCart`.
- Cart links: `Bitsnap.addProductToCart(id, qty, metadata, { url })` stores the
  product page with the cart line (localStorage), and the cart links the
  item's image and name to it. Relative URLs are resolved against the page
  that adds the item; only `http`/`https` are kept (`cartItemURL`). The
  `ADD_TO_CART` postMessage accepts `url` too. `ProductList`'s default action
  passes `productHref(product)`.
- Rating (since 1.25.0): `showRating` adds `rating=1` to every list request
  (pass `initialData` fetched with `&rating=1`) and shows "★ 4,8 (12)" on cards
  with `rating`; cards without one show nothing. Off by default.
- Quote-only (since 1.28.0): `quoteOnly: true` products (3D prints, quoted
  services) show the `quote` text ("Wyceń") instead of the price (their
  `price` is 0) and no compare-at price, unless `quoteShowsPrice: true` (then
  `price`, "od" with `priceFrom`). They are never added to the cart from the
  list, whatever `addToCart` says (`productCardPrice` in `format.ts`).
- Styling: `appearance={{ theme, tokens, elements }}`, scoped to
  `[data-bitsnap-products]`. Texts: `texts`, Polish and English defaults by
  `locale`.
- Do not use React Query, `setProjectID` or `setCustomHost` for the list or
  categories themselves; `useProducts` and `useCategories` take everything as
  arguments.

## Shop search (`bitsnap-react/search`, since 1.58.0)

`<ShopSearch projectID>` (box with a dropdown, or an overlay), `useShopSearch`
(headless) and the script `bitsnap-search.js` (no React). Public project ID only:
no key, no `setProjectID`, no CSS import. README has the props and attributes, the
[Shop search API](https://docs.bitsnap.pl/en/reference/shop-search-api/) the fields of an answer.

For a shop with its own front end:

```tsx
<ShopSearch
  projectID={projectID}
  kinds={["product", "category"]} // without the pages of the Bitsnap site
  productHref={(product) => `/shop/product/${product.slug}`}
  categoryHref={(category) => `/shop/category/${category.slug}`}
  resultsHref="/search" // gets ?q=
  groups={groups} // your own results: { id, title, items: list | (query, signal) => items }
  navigate={(href) => router.push(href)}
/>
```

- `productHref` / `categoryHref`: `null` shows the result without a link, `undefined`
  gives its address on Bitsnap.
- A group function runs once per query (again when the search is repeated after a 429
  or an error). Data that you load yourself (`useEffect`, React Query) goes in as a
  list, which updates when it changes; a function that closes over it stays empty
  until the buyer types something else.
- Look: `appearance.tokens`, then `elements[slot].style`. `className` works only on
  `root`; in CSS use `.my-search[data-bitsnap-search] [data-bitsnap-search-slot="itemTitle"]`
  (`my-search`: the class of the root). A weaker selector loses.
- Render it in a client component or island and let the browser ask: the API
  limits count per IP address, so a server would share one limit among all buyers.
- Domain: the site must be in the project's website address, success or cancel
  URL, as for `ProductList`. `localhost` works.
- `host`: leave it out on the shop's own site and on `*.bitsnap.site`. Pass `""` on a
  shop's domain connected to Bitsnap, and `"https://bitsnap.pl"` on a website
  uploaded as a ZIP (it serves no API).
- Keep the box when the shop has no search (404) or the API fails: it shows a calm
  line, and own groups and "see all results" go on working. To hide it, use the hook and
  `error.status === 404`.
- Hook: spread `getLinkProps(result)` on the `<a>`; it sets the address, counts the
  click and uses the router. `defaultQuery` is only the first text, so a results
  page passes `key={q}`. `price: null` means no price, or "Get a quote" with
  `quoteOnly`; never print 0. Say "similar results" when `relaxedQuery` is true.
  Show a button for `retry` only when `error.status !== 429`: that pause ends by itself.

Contributors, code in `src/components/search/` (entry `src/search/index.ts`):

- Contract: `docs/shop-search-api.md` in the Bitsnap repository. `client.ts` has the
  request, the parser, the link rule and the click count. The parser stays
  tolerant: unknown keys, kinds and card types are ignored and one bad item is
  dropped, not the answer.
- `engine.ts` is the data work without a framework (debounce, abort, pauses after 429
  and 404, own groups from `groups.ts`, links, clicks). A 429 pause grows and ends with
  a request only while `setActive` is true (the widget: open) and the tab is seen.
  `widget.ts` adds dropdown, overlay, keyboard, focus and the live region. `view.ts` is
  the one markup for both adapters: `ShopSearch.tsx` passes React's `createElement`,
  `src/search/embed.ts` the small one of `dom.ts`. Change behaviour there, never in one
  adapter.
- `useShopSearch.ts` sits on the engine alone.
- Every link from the API or a group goes through `safeSearchHref` (`http`, `https`,
  relative). `resolveSearchHost` reads `location`, so call it for a request, never in
  render (hydration).
- A row (`role="option"`) is one link with plain content. Anything interactive
  belongs in an answer card, before the listbox, where Tab reaches it.
- `styles.ts`: rules only under `[data-bitsnap-search]`, no quotes and no `>` (React
  writes the text of `<style>` as it is). At most as strong as two attributes, states in
  `:where()`, so the documented selector wins (tested). The root gets no layout, so
  `hidden md:block` works on it. Slots in `SEARCH_SLOT_NAMES` and tokens are public;
  inner names are not.
- The live region is beside the box, in the overlay inside the `<dialog>`: a modal
  dialog hides everything outside it from screen readers.
- Clicks: only results of the API, with the position in their own list of the
  server's answer (`serverPosition`, also when the parser dropped an item) and the
  query of the shown answer. Own groups and answer cards send none.
- Limits: 17.5 KB gzip for the script (`test/search-build.test.cjs`), `search` in
  `size-budget.json`. The Bitsnap app must serve the script too (see the last points
  of [Live chat](#live-chat-bitsnap-reactlive-chat-and-the-chat-embeds)).
- Tests: `src/components/search/*.test.ts(x)` and `src/search/embed.test.ts` in
  `npm test`, `pnpm test:search-ssr`, `pnpm test:search-build` (after a build),
  types in `test/consumer/search-usage.tsx`. See every state with a mocked API in
  `example/search` (repository only), and the real one with `?state=live&project=<id>`.

## Cart checkout (`BitsnapCheckout`)

"Go to checkout" (`nextStep` text) posts the cart to `{host}/api/integrations/{projectID}/public-commerce/buy`
(`createPaymentURL` in `src/components/checkout/methods.ts`, body built by
`cartLinkRequest` in `CartProvider.tsx`) and redirects to the returned `url`.

- Payment method choice: while the drawer shows a cart with a country,
  `payment-methods` gets the same body (react-query, keyed by the cart lines,
  country and locale). A non-null `choice` renders `PaymentMethodChoice`
  (online, transfer / BLIK to the seller's phone, `cod` cash on delivery; first
  of `methods` selected) and `/buy` gets `paymentMethod`. `cod` refused by the
  shop comes back as `gateway-not-configured` and shows
  `paymentMethodCodUnavailable`. Anything else (null, error, 404 of an old backend, 5 s
  timeout) is "no choice": plain `/buy`, no `paymentMethod`. A click before the
  answer waits for it and, if a choice arrives, shows it instead of buying.
  While a new country or cart is asked for, the last choice stays as
  `placeholderData` without `cod` (`withoutCod`); a click then fetches the new
  answer and buys only if it still offers the selected method.
- `src/gen/proto/public/v1/public_api_pb.ts` comes from `node scripts/gen-public-api.mjs <proto folder of Bitsnap>`, which
  leaves out the methods that `src/` never calls, and what it does not need of `audiobooks_pb.ts` and
  `push_notifications_pb.ts`: the descriptors are a part of every bundle.
- What was paid (`purchase.ts`, with its state table, and `purchase-server.ts`): the cart has the id of its purchase, and
  only the server says how a payment of it ended, what the buyer reads and what they may do. No answer is "unknown", never
  "failed". `FakePurchases` (`purchase-testing.ts`) is that server in tests, and `fixtures/purchase-answers.json` (byte-equal
  in Bitsnap, which records it) checks it. Bought lines and the code of a link leave the cart in one place, `takeOrderOut`
  (`CartProvider.tsx`). `pending-order.ts` only reads the order of a page address and the record of 1.61 and older.
- The cart is kept until a `/payment/common/...` order is paid, or `placed` (a `cod` order the buyer
  accepted on the order's details form; it is paid to the courier). A
  `/payment/manualPayment/<project>/<order>` page is a placed order paid
  outside Bitsnap, so the cart is cleared at once.
- Express buttons (Apple Pay, Google Pay, InPost Pay, Revolut Pay) are
  separate online flows. In the cart they render in `CartExpressArea.tsx`:
  48 px high through each widget's own option (Apple/Google `style.height`,
  Revolut `buttonStyle.height`; InPost keeps its own), artwork colour by
  theme. The reset skips their DOM. A Google Pay that stays `.not-ready` (the
  buyer has no saved card) and an `<inpost-izi-button>` its script never
  defined take no space (`cart.css`).
- Visual QA: `example/checkout` (repository only, not in the npm package; its README lists the URL parameters;
  `?express=1` answers every express provider as available, `?host=preflight`
  is a hostile host page, `?cart=many` a long cart).
- Warm-up (`cart-warmup.ts`, since 1.31.0): the inner `CartComponent` registers
  its `QueryClient` and provider, and at the first idle moment
  (`requestIdleCallback`, 500 ms timeout; `setTimeout` fallback) prefetches the
  `cart-products` and `cart-available-countries` queries. Hover/focus of the
  cart button, `Bitsnap.warmUp()` and `ProductList` after add also prefetch
  `cart-payment-methods` (needs a stored country). Keys and `staleTime` come
  from `cart-queries.ts`, shared with the drawer: change a key there, never in
  one place. Nothing runs on the server, with an empty cart or, for idle and
  hover, with `prefetch={false}`. It must never send a cart event or write the
  cart. Test: `cart-warmup.test.tsx`.
- Tests mock `fetch` by URL: `cart-buy-error.test.tsx`, `cart-payment-method.test.tsx`.
- Presentation (since 1.32.0): `presentation="drawer"` (default) or `"dialog"`;
  compact layout `(max-width: 639.98px), (max-height: 500px)` makes the drawer
  full screen and the dialog a bottom sheet. One shell, `CartFrame.tsx`, for
  both; differences are `cart.css` rules on `data-bitsnap-checkout-presentation`.
  The dialog panel (`Dialog.Content`) is itself the centred box: no wrapper
  around it (it would cover the overlay and swallow outside clicks). Keep
  `onPointerDownOutside` prevented: only the overlay's click closes. Tests
  loop over both presentations (`cart-a11y.test.tsx`, `cart-presentation.test.tsx`).
- Cart look (D22, since 1.32.0): every colour, radius, shadow and text size in
  `cart.css` reads a `--bitsnap-checkout-*` token variable (`CHECKOUT_TOKEN_VARIABLES`)
  or a `--bsc-*` alias of one. A per-theme literal (control border, skeleton,
  overlay, `color-scheme`) is the fallback of its own variable, which no theme
  preset may write (a preset value cannot be told apart from a merchant's).
  Font sizes come from the `--bsc-t*` scale on `fontSize`, never px. Token
  values pass through as written (`var(--site-x)` works); only a value with a
  `;` is dropped (`omitUndefined`). Tests: the "follows the site's look"
  blocks in `cart-css.test.ts` and `appearance.test.ts`.
- The cart root's theme is `data-bitsnap-checkout-theme="dark|light"`, never
  a bare `dark`/`light` class (a host `.dark { ... }` rule or class-based
  `dark:` variant would match it). The root has no `bitsnap-react` class
  (`index.css` sets `--background` & co. on `.bitsnap-react`) and the cart
  writes no shadcn variable (`CHECKOUT_SHADCN_VARIABLES` is empty): either
  would break a token `var(--background)` that follows a shadcn host. Returns and
  products still map onto shadcn variables; `resolveBoundaryStyle` skips a
  mapping whose value reads that same variable.
- `data-bitsnap-cart-open` on `<html>` while a cart is open is a contract with
  the consent module (`src/consent/ui.ts` in `@bitsnap/core` mirrors it and
  hides its banner); the literal is repeated on both sides because consent must not
  import the cart.

## Chat (`ChatThread`, `Channel`, panel "Wiadomości")

Buyer side of `bitsnap-messaging`. Code in `src/chat/`; the subpath
`bitsnap-react/chat` is loaded on demand by the panel and by the lazy
`ChatThread` / `Channel` of the main entry.

- `client.ts`: HTTP calls with `Authorization: Bearer <panel session or bcht_
  token>` and `X-Bitsnap-Project`. `GET /v1/me`, `POST /v1/threads
  {product_id}`, messages (newest first, `before` = message id), send (202
  pending, `client_id` = the optimistic id), delete, mute, reports, receipts,
  realtime token. Errors are `ChatError` (`code`, `status`, `retryAfter`, `data`).
- `realtime.ts`: realtime token, then a dynamic `import("@nats-io/nats-core")`
  and a subscribe-only WebSocket on the conversation's subject (taken from the
  token's `subjects`); polling while that fails. Never import NATS statically.
- `useConversation.ts`: resolve the thread (open it for a pack without one),
  load, merge live events by id, optimistic send, lock state.
- Panel: the nav shows "Wiadomości" when the products answer has CHAT or
  COMMUNITY products or `chat_api_url` (`src/panel/chat-visibility.ts`); URL
  params `state=messages&chatProject=&thread=` or `&channel=`.
- Tests mock `fetch` by path: `src/chat/*.test.ts(x)`.

## Express checkout (`InPostPayButton`, `RevolutPayButton`)

The cart-aware express API lives at
`{host}/api/integrations/{projectID}/public-commerce/express/*`:
`availability`, `cart`, `cart-snapshot`, `inpost/start`, `inpost/status`,
`revolut/start`, `revolut/status`. A guest cart is authorized by the
`x-bitsnap-cart-token` header; the id alone grants nothing and the token is
never put in a URL or body.

- `src/express/contracts.ts` mirrors the server contract;
  `client.ts` sends requests and turns an old backend (404/501/HTML),
  a network error or an unknown shape into a typed failure, never a throw.
- `cart-record.ts` keeps the token in localStorage under
  `bitsnap-express-cart:<host>:<project>`, with the environment, the last
  confirmed revision and the last synced lines. A record of another project,
  host or environment is dropped, not reused.
- `cart-session.ts` owns the cart lifecycle: upload with `expectedRevision`,
  three-way merge on `revision-conflict` (disjoint edits combine; a same-line
  quantity conflict is surfaced and never written as a guess), start a new cart
  on `cart-locked`/`not-found`/`forbidden`, detect edits during a request, adopt
  the canonical snapshot on provider events (with products added in the
  meantime preserved), and clear the record after a confirmed purchase so the
  next express attempt uploads what is left.
- `delivery-quote.ts` asks the public pre-order API for delivery methods and
  remembers the quote. Availability and provider start send the same
  `delivery`/`deliveryMethod` body; a missing quote hides the buttons. Revolut
  Pay express has no shipping address, so its button stays hidden for a cart
  that needs delivery; use the regular checkout there.
- `revolut-sdk.ts` lazy-loads the official embed script per mode (prod/sandbox)
  and `revolut.ts` holds the public config reader, the `createOrder` token rule
  and the bounded status polling. `revolut/status` is the only source of
  `completed`. Before `createOrder` returns a token the SDK revalidates the
  server total; a changed total remounts the button instead of paying the stale
  amount.
- `inpost-widget.ts` lazy-imports `@inpost-pay/widget` (browser only; its
  bundle touches `self`), reads the canonical `widgetApiBaseUrl` /
  `widgetScriptUrl` (legacy `apiBaseUrl` still accepted) and forces the
  environment's sandbox/production API, so a test widget never calls production.
  It renders the documented `<inpost-izi-button>` element and refuses a second
  project's page-wide widget while one is mounted.
- InPost `orderCreated` is only a hint: the button calls `inpost/status`, keeps
  the cart on pending/error, and clears purchased lines only after the signed
  server-side order state is `completed`. A remount asks again for a pending
  attempt.
- `components/express/*` are the React buttons. The standalone wrappers add the
  instrumentation, texts and appearance providers; `CartComponentContent` uses
  the inner variants inside the checkout's `paymentButtons` slot. Standalone
  buttons subscribe to local cart writes (and cross-tab storage events), so
  their availability follows quantity, remove, country and coupon edits.
- Tests: `src/express/*.test.ts` (client, records, session merge/conflicts,
  delivery quote through the components, polling, loaders),
  `src/components/express/*.test.tsx` (widget lifecycle, confirmed cleanup,
  conflict/pending retention, price remount, duplicate clicks, remount, SSR) and
  `test/consumer/express-usage.tsx` (public types).

## Order history in the panel (`OrderHistory`)

The panel's order view (`PublicOrderPage`) shows "Historia zamówienia" of the
buyer's own order inside the status card. Code in `src/panel/order-history/`.

- Data: `PublicApiService.GetOrderHistory` (`project_id`, the panel session as
  `access_token`, `order_id` = `GetOrders` `OrderSummary.id`, `page_token`,
  `page_size` 10). Newest first; "Pokaż więcej" follows `next_page_token`.
- `lines.ts` builds each sentence from `kind` + `params` with the panel's own
  texts (`texts.ts`, pl/en); `summary_key` is the dashboard's and is ignored.
  Order statuses use `orderStatusLabel` (`src/panel/texts.ts`), return
  statuses the returns texts. An unknown kind is skipped (`null`); an empty
  param uses the sentence variant without it, so no raw key, "undefined" or
  empty brackets. Only an https `link_url` becomes the invoice link.
- Quiet by design: no session, no entries, a failure answer, an error or an
  older server (UNIMPLEMENTED) render nothing, with no retry and no toast.
- Colours are the card tokens (`bg-muted`, `text-muted-foreground`), so the
  block follows the card in light and dark mode.
- Tests: `src/panel/order-history.test.tsx` (fetch mocked by path).

## Notification settings in the panel (`NotificationSettings`, since 1.26.0)

"Konto" (`PanelProfile`) and the `state=notifications` screen render
`src/panel/notifications/NotificationSettings.tsx`.

- Data: `PublicApiService.GetNotificationSettingsDetails` (`project_id`, the
  panel session as `access_token`); saves with `UpdateNotificationSettings`
  (`enabled_methods`, empty `modifications`, `newsletter_subscribed`), then
  reads again (switching e-mail off may withdraw the newsletter server-side).
  While saves run the switches show what was sent; only the read of the
  latest save puts them back on the server's answer (an earlier save's read
  must not flip a switch back).
- Newsletter switch only when `newsletter_subscribed` is present: true = on
  (switching off sends `newsletter_subscribed: false`), false = off and
  disabled with the "sign up again" hint (`newsletter_signup_url`, http(s)
  only, else the no-link text). Never send `true`: it does not subscribe
  (double opt-in only). Channel saves leave the field absent.
- Quiet: no session, a failure (the shop has no notification settings:
  NotFound), or an older server render nothing (`fallback` on the
  notifications screen). Texts in `notifications/texts.ts` (pl/en).
- Tests: `src/panel/notification-settings.test.tsx` (fetch mocked by path).

## Course view (`PanelCourse`)

The customer panel opens a purchased course inside the panel (no redirect to
kursy.bitsnap.pl). Import `PanelCourse` from `bitsnap-react/course`; the panel
itself loads it with a dynamic import, so the video player (hls.js), DOMPurify
and the tests are not in the main ESM bundle.

```tsx
import { PanelCourse } from "bitsnap-react/course";

<PanelCourse accessId={product.accessId} onBack={() => history.back()} />
```

Rules:

- Data goes through `CourseDataSource` (`src/course/types.ts`). The default is
  `createRpcCourseDataSource({ accessId })`: `UserPanelCourseService` on
  `{host}/api/rpc` with the panel session token (`accessId` + `accessToken`
  like `userPanelGetCourseDetails`; no project or course id in requests).
  Pass `dataSource` to feed another source (the creator preview of the
  dashboard) and `preview` to show the "Podgląd" badge and skip progress saving.
- Deep links: the panel keeps the course in the URL, `?state=course&course=<accessId>&item=<lessonOrTestId>`
  (values are JSON-encoded by `useUrlSearchParams` like the other params; plain
  values work too). Reload keeps the lesson; browser back/forward move between
  lessons. `PanelProductGrid` opens courses directly; `PanelProductDetails` of a
  course product shows an "open the course" button.
- Lesson HTML is always rendered through `sanitizeLessonHtml` (DOMPurify; no
  iframes, forms, inline styles). It returns `""` without a DOM, so lesson HTML
  never appears in server-rendered output.
- Video: `hls.js`, native HLS on Safari. Position is saved every ~15 s while
  playing and on pause/end/leaving; a lesson completes at 80 %, as in the LMS (`logic.ts`).
- Texts: `texts` prop over Polish/English tables (`src/course/texts.ts`).
- Lesson check (since 1.47.0, `src/course/LessonCheck.tsx`): card under the
  lesson content, bar offer after completion, one question per screen graded
  by `getAnswerFeedback`, one `submitTest` per attempt. The question inputs live
  in `QuestionEditors.tsx`, shared with `TestPane`. A data source without
  `getAnswerFeedback` shows no check; kinds other than mcq, fill_gap and
  sort_order are skipped (the stored percent counts them as 0, a server
  rule). The runner (`LessonCheckRunner.tsx`) is a lazy chunk.
- The contract is drafted in `proto-draft/` (see its README); generated code in
  `src/gen/proto/public/v1/user_panel_course_*` comes from
  `./proto-course-draft.sh`.

Tests: `npm test` (unit), `pnpm test:catalog-ssr` (builds, then renders the
list on the server from `initialData`), `pnpm test:course-ssr` (builds, then
renders the course view on the server). Never run `pnpm build:publish` unless
asked to release: it publishes to npm. Releases normally go out through the
`Publish` workflow (`.github/workflows/publish.yml`) when a `v*` tag is pushed;
it authenticates with npm trusted publishing, so no token is involved.

## Live chat (`bitsnap-react/live-chat` and the chat embeds)

The shop's chat with its visitors (not the paid chat of `src/chat/`). Render
`<BitsnapLiveChat projectKey>` once, or paste the script tag, not both. For a
proactive message use `<LiveChatMessage id text when replies>` or the JSON block
`data-bitsnap-chat-messages`; from code use `useLiveChat()`, or
`window.BitsnapChatQueue` outside React. Never call `window.BitsnapChat` directly
before the script loads and never put it there yourself: the loader stops when it
exists. README has the fields and triggers.

Contributors, code in `src/live-chat/`:

- `loader.ts` → `dist/embed/bitsnap-chat.js`, on every page of every shop: at most
  7168 B gzip. `message/` → `bitsnap-chat-message.js`, loaded only when a message
  exists: at most 5120 B. `panel/` → `bitsnap-chat-panel.js`, loaded on open.
  `test/live-chat-build.test.cjs` checks the limits after a build.
- The loader lends the message runtime its storage and theme helpers through
  `MessageContext.tools`. Do not import them in `message/`: that adds about 1 KB and
  splits the in-memory storage fallback.
- A change of `protocol.ts` that an older script cannot handle needs a new
  `PROTOCOL`. New optional fields do not.
- Message texts, replies and greetings go through `textContent`. Event `detail` is
  never read. A draft is never sent for the visitor. Only a click on a suggestion
  (`texts.suggestions`) or on the hand-off button sends a ready text.
- `speaker.ts` has the typing dots time (`TYPING_MS`) and the only way to render an
  avatar: `avatarImage` accepts `https://` addresses only and handles a broken image.
  The panel skips the dots for a message the visitor has just answered (`seen`).
- The panel's first message is the privacy notice (row `privacy`): at once, without
  dots, in every conversation. Do not move it behind the greeting: the visitor must
  see it before they write.
- Every `border-radius` in the chat is `calc(<px>*var(--corners,1))`: `setCorners`
  scales them to `look.radius`, the shop's branding. A fixed one breaks sharp shops.
- `panel/reveal.ts` decides when a reply appears: at least 500 ms after the visitor's
  action and one by one, history at once. Every list from the server goes through its
  `sync`. A held message is not in the log, not read and not stored as `:seen`.
- `types.ts` is the public contract, shared by the embed and React.
- A new embed file must also be added in the Bitsnap app
  (`apps/bitsnap/lib/embed-assets.ts`, `scripts/copy-embeds.mjs`), or it answers 404.
- Tests: `src/live-chat/*.test.ts(x)`; `testing.ts` has a page with a manual clock.

## Contact form (`bitsnap-react/contact`, since 1.24.0)

Import `ContactForm` or `useContactForm` from the contact subpath. Pass the public
`projectID`, never a secret. Fetches use `/api/contact/v1/{projectID}/form` and
`/inquiries`; no checkout globals or authentication are needed. Add the merchant
origin to Bitsnap settings → allowed domains before testing an external embed.

Use inline by default, modal with a button `trigger`, or floating with `launcher`.
The seller configuration is authoritative: fields props only hide optional fields,
topics only narrow/reorder seller options. Product context is a read-only chip.
Seller success/promise/consent strings win over local defaults. Consent permits
only escaped text and HTTPS markdown links. Disabled forms render nothing.

Keep typed values on failure; reuse the per-form idempotency key for retries.
Call `reset` for another inquiry. For headless UI, render field errors accessibly,
focus the first invalid field and run captcha only when the config requires it.
Appearance uses `theme`, `tokens`, `elements` and `data-bitsnap-contact-slot`.
Tests live in `src/components/contact/contact.test.tsx` and are in `pnpm test`.

## Newsletter (`bitsnap-react/newsletter`, since 1.52.0)

Headless: `useNewsletterForm`, `useNewsletterUnsubscribe` and `FormCaptcha` (also in
`bitsnap-react/contact`, for `useContactForm().captcha`). Fetches use
`/api/site/v1/{projectID}/form`, `/subscribe` and `/unsubscribe`; the contract is
`docs/newsletter-external-forms.md` in the Bitsnap repository.

Render `consent.text` word for word next to an unticked checkbox and link
`consent.privacyUrl`: the server stores that text as evidence and refuses another
version. After success say "check your inbox", never "you are signed up".
`useCaptchaForm` holds the shared state: one token is sent once, the check loads
after the first input, and a submit without a token waits in `verifying`.
Tests live in `src/components/newsletter/newsletter.test.tsx` and are in `pnpm test`.
