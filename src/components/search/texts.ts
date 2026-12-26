import { resolveTexts, type LocaleTables } from "../../lib/texts";

const pl = {
  /** Accessible name of the box, the button and the dialog. */
  label: "Szukaj w sklepie",
  placeholder: "Szukaj w sklepie",
  clear: "Wyczyść",
  close: "Zamknij",
  /** In the open overlay, before the buyer types. */
  hint: "Wpisz nazwę produktu, kategorię albo pytanie, na przykład o zwrot lub dostawę.",
  /** Accessible name of the list of results. */
  results: "Wyniki wyszukiwania",
  /** Read by screen readers. `{query}`, `{count}`. */
  resultsCount: "Wyniki dla „{query}”: {count}.",
  /** Read by screen readers. `{cards}` are the titles of the answers above the results. */
  answersAnnouncement: "Odpowiedź sklepu: {cards}.",
  similar: "Nie ma dokładnych wyników. Pokazujemy podobne.",
  noResults: "Brak wyników dla „{query}”",
  noResultsHelp: "Sprawdź pisownię albo wpisz krótsze hasło, na przykład samą nazwę produktu.",
  error: "Wyniki ze sklepu są teraz niedostępne.",
  rateLimited: "Za dużo wyszukiwań naraz. Wyniki wrócą za kilka sekund.",
  retry: "Spróbuj ponownie",
  allResults: "Zobacz wszystkie wyniki",
  products: "Produkty",
  categories: "Kategorie",
  ownResults: "Polecane",
  pages: "Strony i informacje",
  priceFrom: "od {price}",
  /** Omnibus: what the struck price is. */
  lowestPriceCaption: "Najniższa cena z 30 dni przed obniżką",
  quote: "Wyceń",
  unavailable: "Niedostępny",
  subscription: "Subskrypcja",
  returnsTitle: "Zwroty i reklamacje",
  /** `{days}` is `daysOne` or `daysOther`. */
  returnsWindow: "Na zwrot masz {days}.",
  returnsWindowPhysical: "Na zwrot towaru masz {days}.",
  returnsWindowDigital: "Na zwrot produktu cyfrowego masz {days}.",
  returnsNoWindow: "Zasady zwrotów opisuje regulamin sklepu.",
  returnsLink: "Zgłoś zwrot",
  complaints: "Reklamacje",
  deliveryTitle: "Dostawa",
  deliveryFree: "Bezpłatnie",
  deliveryFreeOver: "bezpłatnie od {price}",
  daysOne: "{count} dzień",
  daysOther: "{count} dni",
  daysRange: "{min}–{max} dni",
  daysFromOne: "od {count} dnia",
  daysFromOther: "od {count} dni",
  daysToOne: "do {count} dnia",
  daysToOther: "do {count} dni",
  deliveryMore: "Więcej sposobów dostawy ({count})",
  legalTitle: "Regulamin i prywatność",
  terms: "Regulamin",
  privacy: "Polityka prywatności",
  seller: "Sprzedawca",
  contactTitle: "Kontakt",
  phone: "Telefon",
  email: "E-mail",
  contactLink: "Strona kontaktowa",
};

export type SearchTextKey = keyof typeof pl;
/** Every string of the search. Pass a part of it as `texts` to change some. */
export type SearchTexts = Record<SearchTextKey, string>;

const en: SearchTexts = {
  label: "Search the shop",
  placeholder: "Search the shop",
  clear: "Clear",
  close: "Close",
  hint: "Type a product, a category or a question, for example about returns or delivery.",
  results: "Search results",
  resultsCount: "Results for “{query}”: {count}.",
  answersAnnouncement: "Answer from the shop: {cards}.",
  similar: "No exact matches. Showing similar results.",
  noResults: "No results for “{query}”",
  noResultsHelp: "Check the spelling or try a shorter phrase, for example just the product name.",
  error: "Results from the shop are not available right now.",
  rateLimited: "Too many searches at once. Results will be back in a few seconds.",
  retry: "Try again",
  allResults: "See all results",
  products: "Products",
  categories: "Categories",
  ownResults: "Recommended",
  pages: "Pages and information",
  priceFrom: "from {price}",
  lowestPriceCaption: "Lowest price in the 30 days before the discount",
  quote: "Get a quote",
  unavailable: "Unavailable",
  subscription: "Subscription",
  returnsTitle: "Returns and complaints",
  returnsWindow: "You have {days} to request a return.",
  returnsWindowPhysical: "You have {days} to return goods.",
  returnsWindowDigital: "You have {days} to return a digital product.",
  returnsNoWindow: "The shop's terms describe how returns work.",
  returnsLink: "Request a return",
  complaints: "Complaints",
  deliveryTitle: "Delivery",
  deliveryFree: "Free",
  deliveryFreeOver: "free from {price}",
  daysOne: "{count} day",
  daysOther: "{count} days",
  daysRange: "{min}–{max} days",
  daysFromOne: "from {count} day",
  daysFromOther: "from {count} days",
  daysToOne: "up to {count} day",
  daysToOther: "up to {count} days",
  deliveryMore: "More delivery options ({count})",
  legalTitle: "Terms and privacy",
  terms: "Terms",
  privacy: "Privacy policy",
  seller: "Seller",
  contactTitle: "Contact",
  phone: "Phone",
  email: "Email",
  contactLink: "Contact page",
};

export function resolveSearchTexts(locale = "pl-PL", overrides?: Partial<SearchTexts>): SearchTexts {
  return resolveTexts({ pl, en } satisfies LocaleTables<SearchTextKey>, locale, overrides);
}

/** Fills `{name}` placeholders. */
export function fillText(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}

const formatters = new Map<string, Intl.NumberFormat>();

/**
 * Money from minor units with the decimals the currency really has (2 for PLN,
 * 0 for JPY, 3 for KWD). A wrong locale falls back to Polish, a wrong currency
 * code to a plain number.
 */
export function formatMinor(amountMinor: number, currency: string, locale = "pl-PL"): string {
  for (const tag of [locale, "pl-PL"]) {
    try {
      const key = `${tag} ${currency}`;
      const formatter = formatters.get(key) ?? new Intl.NumberFormat(tag, { style: "currency", currency });
      formatters.set(key, formatter);
      return formatter.format(amountMinor / 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 2));
    } catch {
      // RangeError: unknown locale or currency.
    }
  }
  return `${(amountMinor / 100).toFixed(2)} ${currency}`;
}
