import {
  EMPTY_ANSWER,
  EXAMPLE_ANSWER,
  EXAMPLE_CARDS,
} from "../../../src/components/search/testing";

type Answer = Record<string, unknown> & { products: unknown[]; answerCards: unknown[] };

const picture = (name: string) => `${location.origin}/img/${name}.svg`;

const product = (slug: string, title: string, image: string | null, more: Record<string, unknown>) => ({
  ...EXAMPLE_ANSWER.products[0],
  id: `prodv2_${slug}`,
  slug,
  title,
  url: `/p/${slug}`,
  imageUrl: image && picture(image),
  ...more,
});
const pln = (amountMinor: number, more = {}) => ({
  amountMinor,
  currency: "PLN",
  from: false,
  compareAtMinor: null,
  ...more,
});

/** The answer of the contract's example, with pictures that exist and more products. */
const results = {
  ...EXAMPLE_ANSWER,
  products: [
    { ...EXAMPLE_ANSWER.products[0], imageUrl: picture("kubek-gliniany") },
    product("kubek-granatowy", "Kubek granatowy z uchem, szkliwiony ręcznie, 450 ml", "kubek-granatowy", {
      price: pln(124900),
    }),
    product("kubek-bialy", "Kubek biały", "kubek-bialy", { price: pln(3900), inStock: false }),
    { ...EXAMPLE_ANSWER.products[1] },
    product("kubek-z-nadrukiem", "Kubek z nadrukiem", "nie-ma-takiego-pliku", {
      price: pln(5500, { from: true }),
      quoteOnly: true,
    }),
    product("kubek-miesiaca", "Kubek miesiąca", "miska", { price: pln(4500), isRecurring: true }),
  ],
  categories: [{ ...EXAMPLE_ANSWER.categories[0], imageUrl: picture("kubki") }],
  totalCount: 23,
};

const answers: Record<string, Answer> = {
  results,
  few: { ...results, answerCards: [], products: results.products.slice(0, 2), pages: [] },
  delivery: {
    ...EMPTY_ANSWER,
    answerCards: [EXAMPLE_CARDS.delivery],
    pages: [{ kind: "faq", title: "Kiedy wyślecie paczkę?", snippet: "W ciągu dwóch dni roboczych.", url: "/#faq" }],
  },
  "delivery-many": {
    ...EMPTY_ANSWER,
    answerCards: [
      {
        type: "delivery",
        methods: ["Kurier DPD", "Paczkomat InPost", "Orlen Paczka", "Kurier za granicę", "Poczta Polska", "Odbiór osobisty"].map(
          (name, index) => ({
            ...EXAMPLE_CARDS.delivery.methods[index === 5 ? 1 : 0],
            name,
            priceMinor: index === 5 ? 0 : 1099 + index * 400,
            from: index === 3,
          }),
        ),
      },
    ],
  },
  returns: { ...results, answerCards: [EXAMPLE_CARDS.returnsWithoutWindow], products: [], categories: [] },
  legal: { ...EMPTY_ANSWER, answerCards: [EXAMPLE_CARDS.legal], pages: [EXAMPLE_ANSWER.pages[1]] },
  contact: { ...EMPTY_ANSWER, answerCards: [EXAMPLE_CARDS.contact] },
  similar: { ...results, answerCards: [], products: results.products.slice(1, 3), pages: [], relaxedQuery: true },
  empty: EMPTY_ANSWER,
};

const byWords: [RegExp, string][] = [
  [/dostaw|wysy|paczkomat/i, "delivery"],
  [/zwrot|reklamac/i, "returns"],
  [/regulamin|prywatno|rodo/i, "legal"],
  [/kontakt|telefon/i, "contact"],
  [/kub|kube|mug/i, "results"],
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/**
 * `state=live`: the real API answers. Clicks are only written to the log, so
 * trying things out does not change the seller's statistics.
 */
export function watchLiveSearch(sendClicks: boolean, onRequest: (line: string) => void) {
  const original = window.fetch;
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.pathname.endsWith("/public-commerce/search-click")) {
      onRequest(`click ${sendClicks ? "sent" : "not sent"} ${init?.body}`);
      return sendClicks ? original(input, init) : new Response(null, { status: 204 });
    }
    if (!url.pathname.endsWith("/public-commerce/search")) return original(input, init);
    const q = url.searchParams.get("q") ?? "";
    onRequest(`search ${q}`);
    const response = await original(input, init);
    onRequest(`answer ${response.status} ${q}`);
    return response;
  };
}

/** Answers the search API from memory. `state` fixes the answer, else the words of the query choose it. */
export function installSearchMocks(state: string | null, latency: number, onRequest: (line: string) => void) {
  const original = window.fetch;
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (!url.pathname.includes("/public-commerce/search")) return original(input, init);
    if (url.pathname.endsWith("/search-click")) {
      onRequest(`click ${init?.body}`);
      return new Response(null, { status: 204 });
    }
    const q = url.searchParams.get("q") ?? "";
    onRequest(`search ${q}`);
    await new Promise((resolve) => setTimeout(resolve, latency));
    if (state === "404") return json({ error: "not_found" }, 404);
    if (state === "429") return json({ error: "rate_limited" }, 429);
    if (state === "500") return json({ error: "internal" }, 500);
    if (state === "503") return json({ error: "MAINTENANCE", message: "Back soon", retryAfter: 60 }, 503);
    if (state === "html") return new Response("<html>502 Bad Gateway</html>", { status: 200 });
    if (state === "offline") throw new TypeError("Failed to fetch");
    const name = state ?? byWords.find(([words]) => words.test(q))?.[1] ?? "empty";
    const answer = answers[name] ?? EMPTY_ANSWER;
    const kinds = url.searchParams.get("kinds")?.split(",");
    return json({
      ...answer,
      ...(url.searchParams.get("answerCards") === "0" && { answerCards: [] }),
      ...(kinds && !kinds.includes("faq") && { pages: [] }),
    });
  };
}
