/**
 * The examples of the API contract (`docs/shop-search-api.md` in the Bitsnap
 * repository), word for word. Used by the tests and by `example/search`.
 */
export const EXAMPLE_ANSWER = {
  baseUrl: "https://kubkarnia.bitsnap.site",
  answerCards: [
    {
      type: "returns",
      windowDays: 30,
      windowKind: "physical",
      returnsUrl: "/panel/Rz8K/zwroty",
      complaints: { email: "sklep@kubkarnia.example", address: "Gliniana 1, 00-001 Warszawa" },
    },
  ],
  products: [
    {
      kind: "product",
      id: "prodv2_Rz8K",
      slug: "kubek-gliniany",
      title: "Kubek gliniany",
      snippet: "Ręcznie toczony, 300 ml.",
      url: "/p/kubek-gliniany",
      imageUrl: "https://cdn.example/kubek-gliniany.jpg",
      price: { amountMinor: 4900, currency: "PLN", from: true, compareAtMinor: 5900 },
      inStock: true,
      productType: "physical",
      isRecurring: false,
      quoteOnly: false,
      categorySlugs: ["kubki"],
    },
    {
      kind: "product",
      id: "prodv2_Kd2L",
      slug: "kubek-na-zamowienie",
      title: "Kubek na zamówienie",
      snippet: "Z Twoim wzorem.",
      url: "/p/kubek-na-zamowienie",
      imageUrl: null,
      price: null,
      inStock: true,
      productType: "service",
      isRecurring: false,
      quoteOnly: true,
      categorySlugs: [],
    },
  ],
  categories: [
    {
      kind: "category",
      id: "cat_Rz8K",
      slug: "kubki",
      title: "Kubki",
      snippet: "Kubki i filiżanki z naszej pracowni.",
      url: "/?category=kubki",
      imageUrl: "https://cdn.example/kubki.jpg",
    },
  ],
  pages: [
    { kind: "faq", title: "Czy mogę zwrócić kubek?", snippet: "Tak, w ciągu 30 dni.", url: "/" },
    {
      kind: "legal",
      title: "Regulamin",
      snippet: "Regulamin: Kubkarnia sp. z o.o.",
      url: "https://firma.example/regulamin",
    },
  ],
  ownResults: [],
  totalCount: 5,
  relaxedQuery: false,
};

export const EXAMPLE_CARDS = {
  returnsWithoutWindow: {
    type: "returns",
    windowDays: null,
    windowKind: null,
    returnsUrl: "/panel/Rz8K/zwroty",
    complaints: { email: "sklep@kubkarnia.example", address: null },
  },
  delivery: {
    type: "delivery",
    methods: [
      {
        name: "Kurier",
        priceMinor: 1500,
        currency: "PLN",
        from: true,
        freeOverMinor: 20000,
        minDays: 1,
        maxDays: 2,
      },
      {
        name: "Odbiór osobisty",
        priceMinor: 0,
        currency: "PLN",
        from: false,
        freeOverMinor: null,
        minDays: null,
        maxDays: null,
      },
    ],
  },
  legal: {
    type: "legal",
    termsUrl: "https://firma.example/regulamin",
    privacyUrl: "https://bitsnap.pl/regulations/polityka-prywatnosci",
    seller: { name: "Kubkarnia sp. z o.o.", address: "Gliniana 1, 00-001 Warszawa, NIP: 1234567890" },
  },
  contact: {
    type: "contact",
    name: "Kubkarnia sp. z o.o.",
    address: "Gliniana 1, 00-001 Warszawa, NIP: 1234567890",
    phone: "600 100 200",
    email: "sklep@kubkarnia.example",
    contactUrl: "/kontakt",
  },
};

export const EMPTY_ANSWER = {
  baseUrl: "https://kubkarnia.bitsnap.site",
  answerCards: [],
  products: [],
  categories: [],
  pages: [],
  ownResults: [],
  totalCount: 0,
  relaxedQuery: false,
};
