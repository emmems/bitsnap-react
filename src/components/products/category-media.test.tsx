import assert from "node:assert/strict";
import { afterEach, before, describe, it } from "node:test";
import { setupReactPage } from "@/src/analytics/react-testing";
import { BitsnapModels } from "@/src/models";
import type { ProductListData, PublicCategory, PublicListProduct } from "./fetch.ts";

const page = setupReactPage();

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let ProductList: typeof import("./ProductList.tsx").ProductList;
let fetchCategories: typeof import("./fetch.ts").fetchCategories;
let sanitizeCategoryHtml: typeof import("./rich-text.ts").sanitizeCategoryHtml;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  ({ ProductList } = await import("./ProductList.tsx"));
  ({ fetchCategories } = await import("./fetch.ts"));
  ({ sanitizeCategoryHtml } = await import("./rich-text.ts"));
});

const originalFetch = globalThis.fetch;
const roots: Array<{ unmount: () => void }> = [];

afterEach(async () => {
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

const BASE = {
  id: "cat_1",
  slug: "kursy",
  name: "Kursy",
  description: null,
  defaultSort: "manual",
  productCount: 3,
} as const;

function product(n: number): PublicListProduct {
  return {
    id: `prod${n}`,
    uniqueSlug: `slug-${n}`,
    name: `Product ${n}`,
    shortDescription: null,
    image: null,
    price: 1000 * n,
    currency: "PLN",
    compareAtPrice: null,
    priceFrom: false,
    variantCount: 1,
    isRecurring: false,
    available: true,
    addToCart: true,
  };
}

const CATEGORIES: PublicCategory[] = [
  {
    ...BASE,
    imageUrl: "https://files.bitsnap.pl/cat/kursy.png",
    descriptionHtml: "<h2>Kursy online</h2><p>Ucz się <strong>w swoim tempie</strong>.</p>",
  },
  {
    id: "cat_2",
    slug: "ebooki",
    name: "E-booki",
    description: null,
    defaultSort: "newest",
    productCount: 2,
    imageUrl: null,
    descriptionHtml: "<p>Książki do czytania.</p>",
  },
  {
    id: "cat_3",
    slug: "audio",
    name: "Audio",
    description: null,
    defaultSort: "newest",
    productCount: 1,
    imageUrl: null,
    descriptionHtml: null,
  },
];

describe("PublicCategorySchema imageUrl and descriptionHtml", () => {
  it("defaults both to null when an older server omits them", () => {
    const parsed = BitsnapModels.PublicCategorySchema.parse(BASE);
    assert.equal(parsed.imageUrl, null);
    assert.equal(parsed.descriptionHtml, null);
  });

  it("keeps an https image and the description", () => {
    const parsed = BitsnapModels.PublicCategorySchema.parse({
      ...BASE,
      imageUrl: "https://files.bitsnap.pl/a.webp",
      descriptionHtml: "<p>Hi</p>",
    });
    assert.equal(parsed.imageUrl, "https://files.bitsnap.pl/a.webp");
    assert.equal(parsed.descriptionHtml, "<p>Hi</p>");
  });

  it("maps a non-https or malformed image to null and keeps explicit nulls", () => {
    for (const imageUrl of [
      "http://files.bitsnap.pl/a.png",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "/relative.png",
      "",
      42,
      null,
    ]) {
      const parsed = BitsnapModels.PublicCategorySchema.parse({
        ...BASE,
        imageUrl,
        descriptionHtml: null,
      });
      assert.equal(parsed.imageUrl, null, String(imageUrl));
      assert.equal(parsed.descriptionHtml, null);
    }
  });

  it("fetchCategories fills the fields and drops a non-https image", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          items: [
            BASE,
            { ...BASE, id: "cat_2", slug: "b", imageUrl: "http://x.test/a.png", descriptionHtml: 5 },
            { ...BASE, id: "cat_3", slug: "c", imageUrl: "https://x.test/a.png", descriptionHtml: "<p>x</p>" },
          ],
        }),
        { status: 200 },
      )) as typeof fetch;
    const { items } = await fetchCategories({ projectID: "p", host: "https://shop.example.test" });
    assert.deepEqual(
      items.map((item) => [item.imageUrl, item.descriptionHtml]),
      [
        [null, null],
        [null, null],
        ["https://x.test/a.png", "<p>x</p>"],
      ],
    );
  });
});

describe("sanitizeCategoryHtml", () => {
  const sanitize = (html: string) => sanitizeCategoryHtml(html, page.win.document);

  it("keeps the server tag set without attributes", () => {
    assert.equal(
      sanitize(
        '<h2 class="x">T</h2><h3>a</h3><h4>b</h4><p id="p">A<br>B <strong>s</strong><b>b</b><em>e</em><i>i</i><u>u</u><s>s</s></p><ul><li>1</li></ul><ol><li>2</li></ol><blockquote>q</blockquote>',
      ),
      "<h2>T</h2><h3>a</h3><h4>b</h4><p>A<br>B <strong>s</strong><b>b</b><em>e</em><i>i</i><u>u</u><s>s</s></p><ul><li>1</li></ul><ol><li>2</li></ol><blockquote>q</blockquote>",
    );
  });

  it("strips script, event handlers, style, img and iframe", () => {
    const out = sanitize(
      '<p onclick="alert(1)" style="color:red">Hi<script>alert(1)</script></p><img src="x" onerror="alert(1)"><iframe src="https://evil.test"></iframe><style>p{}</style><div>kept</div>',
    );
    assert.equal(out, "<p>Hi</p>kept");
    assert.doesNotMatch(out, /script|onclick|onerror|style|img|iframe|alert/i);
  });

  it("keeps https and mailto links with forced rel (target only for https), drops other hrefs", () => {
    assert.equal(
      sanitize('<a href="https://bitsnap.pl/x" target="_self" rel="opener" onclick="x()">ok</a>'),
      '<a href="https://bitsnap.pl/x" rel="noopener noreferrer" target="_blank">ok</a>',
    );
    assert.equal(
      sanitize('<a href="mailto:hi@example.test">mail</a>'),
      '<a href="mailto:hi@example.test" rel="noopener noreferrer">mail</a>',
    );
    for (const href of [
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://plain.test",
      "/relative",
      "vbscript:x",
    ]) {
      assert.equal(sanitize(`<a href="${href}">x</a>`), "<a>x</a>", href);
    }
  });

  it("returns an empty string without a DOM, for empty input or nothing readable", () => {
    assert.equal(sanitizeCategoryHtml("<p>x</p>", null), "");
    assert.equal(sanitize(""), "");
    assert.equal(sanitize("<p> </p><img src=x>"), "");
  });

  it("returns an empty string when parsing throws (Trusted Types CSP)", () => {
    const real = page.win.document;
    const blocked = {
      implementation: {
        createHTMLDocument: () => {
          const inert = real.implementation.createHTMLDocument("");
          Object.defineProperty(inert.body, "innerHTML", {
            set() {
              throw new TypeError("This document requires 'TrustedHTML' assignment.");
            },
          });
          return inert;
        },
      },
    } as unknown as Document;
    assert.equal(sanitizeCategoryHtml("<p>x</p>", blocked), "");
  });
});

type Deferred = { resolve: () => void };

function mockApi(options: { categories?: PublicCategory[]; hold?: Deferred[] } = {}) {
  const requests: URL[] = [];
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input);
    requests.push(url);
    if (url.pathname.endsWith("/public-commerce/categories")) {
      return new Response(JSON.stringify({ items: options.categories ?? CATEGORIES }), {
        status: 200,
      });
    }
    if (options.hold != null) {
      await new Promise<void>((resolve) => options.hold!.push({ resolve }));
    }
    const body: ProductListData = { totalCount: 1, items: [product(9)] };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return requests;
}

async function flush() {
  await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

async function mount(props: Partial<React.ComponentProps<typeof ProductList>> = {}) {
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  const render = async (next: Partial<React.ComponentProps<typeof ProductList>> = props) => {
    await React.act(async () => {
      root.render(
        <ProductList
          projectID="project-a"
          host="https://shop.example.test"
          analytics={false}
          initialData={{ totalCount: 1, items: [product(1)] }}
          {...next}
        />,
      );
    });
    await flush();
  };
  await render(props);
  return { container, render };
}

const chipFor = (container: HTMLElement, slug: string) =>
  container.querySelector<HTMLButtonElement>(`button[data-category="${slug}"]`)!;
const intro = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-bitsnap-products-slot="categoryIntro"]');

describe("ProductList category chips with icons", () => {
  it("shows the icon before the name and leaves chips without an image as in 1.37.0", async () => {
    mockApi();
    const { container } = await mount({ showCategoryFilter: true, initialCategories: CATEGORIES });

    const withIcon = chipFor(container, "kursy");
    const img = withIcon.firstElementChild as HTMLImageElement;
    assert.equal(img.tagName, "IMG");
    assert.equal(img.getAttribute("data-bitsnap-products-slot"), "categoryIcon");
    assert.equal(img.getAttribute("src"), "https://files.bitsnap.pl/cat/kursy.png");
    assert.equal(img.getAttribute("alt"), "");
    assert.equal(img.getAttribute("loading"), "lazy");
    assert.equal(img.getAttribute("decoding"), "async");
    assert.equal(img.getAttribute("referrerpolicy"), "no-referrer");
    assert.equal(withIcon.children.length, 2);
    assert.equal(withIcon.lastElementChild!.textContent, "Kursy");

    const plain = chipFor(container, "ebooki");
    assert.equal(
      plain.innerHTML,
      '<span class="max-w-[14rem] truncate" title="E-booki">E-booki</span>',
    );
    assert.equal(plain.className, withIcon.className, "same chip classes with or without an icon");
    assert.equal(container.querySelectorAll('[data-bitsnap-products-slot="categoryIcon"]').length, 1);
  });

  it("hides an icon that fails to load", async () => {
    mockApi();
    const { container } = await mount({ showCategoryFilter: true, initialCategories: CATEGORIES });
    const img = chipFor(container, "kursy").querySelector("img")!;
    await React.act(async () => {
      img.dispatchEvent(new page.win.Event("error"));
    });
    assert.equal(chipFor(container, "kursy").querySelector("img"), null);
  });
});

describe("ProductList category intro", () => {
  it("shows the sanitised description of the single selected category above the grid", async () => {
    mockApi({
      categories: [
        { ...CATEGORIES[0], descriptionHtml: '<p onclick="x()">Hi <a href="javascript:x">l</a></p><script>x</script>' },
      ],
    });
    const { container } = await mount({ category: "kursy", initialCategories: [CATEGORIES[0]] });

    const el = intro(container)!;
    assert.ok(el, "intro rendered");
    assert.equal(el.className, "bitsnap-products__intro");
    assert.equal(el.innerHTML, "<h2>Kursy online</h2><p>Ucz się <strong>w swoim tempie</strong>.</p>");
    const grid = container.querySelector('[data-bitsnap-products-slot="grid"]')!;
    assert.ok(el.compareDocumentPosition(grid) & page.win.Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("sanitises again on the client", async () => {
    mockApi();
    const { container } = await mount({
      category: "kursy",
      initialCategories: [
        { ...CATEGORIES[0], descriptionHtml: '<p onclick="x()">Hi <a href="javascript:x">l</a></p><script>x</script>' },
      ],
    });
    assert.equal(intro(container)!.innerHTML, "<p>Hi <a>l</a></p>");
  });

  it("loads the categories for a single selected category without the filter", async () => {
    const requests = mockApi();
    const { container } = await mount({ category: "ebooki" });
    assert.equal(requests.filter((u) => u.pathname.endsWith("/categories")).length, 1);
    assert.equal(intro(container)!.textContent, "Książki do czytania.");
  });

  it("is hidden for no category, several categories, a category without a description, or when turned off", async () => {
    const requests = mockApi();
    for (const props of [
      { showCategoryFilter: true },
      { showCategoryFilter: true, category: ["kursy", "ebooki"] },
      { showCategoryFilter: true, category: "audio" },
      { showCategoryFilter: true, category: "kursy", showCategoryDescription: false },
    ]) {
      const { container } = await mount({ initialCategories: CATEGORIES, ...props });
      assert.equal(intro(container), null, JSON.stringify(props));
    }
    // Without the filter and without a single category nothing extra is requested.
    requests.length = 0;
    await mount({ category: ["kursy", "ebooki"] });
    await mount({ category: "kursy", showCategoryDescription: false });
    assert.equal(requests.filter((u) => u.pathname.endsWith("/categories")).length, 0);
  });

  it("follows the category whose products are shown", async () => {
    const hold: Deferred[] = [];
    mockApi({ hold });
    const { container } = await mount({
      showCategoryFilter: true,
      category: "kursy",
      initialCategories: CATEGORIES,
    });
    assert.match(intro(container)!.textContent ?? "", /Kursy online/);

    await React.act(async () => chipFor(container, "ebooki").click());
    await flush();
    // Products of "ebooki" are still loading: the previous intro stays.
    assert.match(intro(container)!.textContent ?? "", /Kursy online/);

    await React.act(async () => hold.splice(0).forEach((d) => d.resolve()));
    await flush();
    assert.equal(intro(container)!.textContent, "Książki do czytania.");

    await React.act(async () => chipFor(container, "").click());
    await flush();
    await React.act(async () => hold.splice(0).forEach((d) => d.resolve()));
    await flush();
    assert.equal(intro(container), null);
  });
});
