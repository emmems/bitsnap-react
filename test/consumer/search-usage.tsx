import {
  fetchShopSearch,
  SEARCH_TOKEN_VARIABLES,
  ShopSearch,
  useShopSearch,
  type SearchAppearance,
  type SearchGroup,
  type SearchTexts,
  type ShopSearchAnswerCard,
  type ShopSearchProduct,
  type ShopSearchProps,
} from 'bitsnap-react/search';

const groups: SearchGroup[] = [
  { id: 'designers', title: 'Designers', items: [{ title: 'Anna', href: '/designers/anna', snippet: 'Clay', imageUrl: '/anna.jpg' }] },
  { id: 'blog', title: 'Blog', limit: 3, items: async (query, signal) => (await fetch(`/api/blog?q=${encodeURIComponent(query)}`, { signal })).json() },
];
const appearance: SearchAppearance = {
  theme: 'auto',
  tokens: { accent: 'var(--brand)', radius: '0' },
  elements: { root: { className: 'hidden md:block' }, item: { style: { padding: 4 } } },
};
const texts: Partial<SearchTexts> = { placeholder: 'Find a mug' };
const props: ShopSearchProps = {
  projectID: 'project',
  host: '',
  locale: 'en',
  kinds: ['product', 'category'],
  category: ['mugs'],
  sort: 'price_asc',
  inStockOnly: true,
  limit: 8,
  answerCards: false,
  mode: 'trigger',
  resultsHref: (query) => `/search/${encodeURIComponent(query)}`,
  // null: no link. undefined: the address on Bitsnap.
  productHref: (product) => (product.inStock ? `/shop/product/${product.slug}` : undefined),
  categoryHref: (category) => (category.slug === 'sale' ? null : `/shop/${category.slug}`),
  navigate: (href) => history.pushState(null, '', href),
  groups,
  appearance,
  texts,
};
export const search = <ShopSearch {...props} />;
export const controlled = <ShopSearch projectID="project" mode="overlay" open onOpenChange={(open: boolean) => console.log(open)} />;
export const variable: '--bitsnap-search-accent' = SEARCH_TOKEN_VARIABLES.accent;

const cardText = (card: ShopSearchAnswerCard): string => {
  switch (card.type) {
    case 'returns': return `${card.windowDays ?? ''}`;
    case 'delivery': return card.methods.map((method) => method.name).join();
    case 'legal': return card.termsUrl ?? '';
    case 'contact': return card.phone ?? '';
  }
};

export function ResultsPage({ query, page }: { query: string; page: number }) {
  const results = useShopSearch({ projectID: 'project', defaultQuery: query, limit: 24, offset: page * 24, groups });
  const price = (product: ShopSearchProduct) => product.price?.amountMinor ?? null;
  return (
    <section aria-busy={results.isLoading}>
      <input {...results.inputProps} />
      {results.error?.status === 429 ? 'wait' : null}
      {results.answerCards.map((card) => <p key={card.type}>{cardText(card)}</p>)}
      {results.products.map((product) => <a key={product.id} {...results.getLinkProps(product)}>{product.title} {price(product)}</a>)}
      {results.groups.map((group) => group.items.map((item) => <a key={item.href} {...results.getLinkProps(item)}>{item.title}</a>))}
      <button onClick={results.retry}>{results.totalCount}</button>
    </section>
  );
}

export async function onTheServer() {
  const response = await fetchShopSearch({ projectID: 'project', query: 'mug' });
  return response.ok ? response.answer.products.length : response.error.code;
}

// @ts-expect-error the project is needed
export const noProject = <ShopSearch />;
// @ts-expect-error only the root takes a class
export const slotClass: SearchAppearance = { elements: { item: { className: 'mine' } } };
// @ts-expect-error paging is for the hook
export const paged = <ShopSearch projectID="project" offset={10} />;
