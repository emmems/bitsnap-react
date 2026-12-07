import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { BitsnapModels } from "../../models.ts";
import {
  PRODUCT_LIST_BADGE_TONE_PRESETS,
  PRODUCT_LIST_THEME_PRESETS,
  PRODUCT_LIST_TOKEN_VARIABLES,
} from "./appearance.ts";
import { cardBadges, discountPercent, sanitizeBadges } from "./badges.ts";
import { ProductList, type ProductListItemContext } from "./ProductList.tsx";
import type { ProductListData, PublicListProduct } from "./fetch.ts";

const GOLDEN_DIR = join(process.cwd(), "src/components/products/__golden__");

function product(n: number, extra: Partial<PublicListProduct> = {}): PublicListProduct {
  return {
    id: `prod${n}`,
    cartItemId: `var${n}`,
    uniqueSlug: `slug-${n}`,
    name: `Product ${n}`,
    shortDescription: null,
    image: { url: `https://cdn.example/${n}.jpg`, thumbnailUrl: null },
    price: 7500,
    currency: "PLN",
    compareAtPrice: null,
    priceFrom: false,
    variantCount: 1,
    isRecurring: false,
    available: true,
    addToCart: true,
    ...extra,
  };
}

const sale = { key: "sale", label: "-25%", tone: "sale", kind: "auto" } as const;
const soldOut = { key: "sold_out", label: "Wyprzedane", tone: "neutral", kind: "auto" } as const;
const comingSoon = { key: "coming_soon", label: "Wkrótce", tone: "info", kind: "auto" } as const;
const isNew = { key: "new", label: "Nowość", tone: "new", kind: "auto" } as const;

function render(items: PublicListProduct[], props: Record<string, unknown> = {}) {
  return renderToString(
    createElement(ProductList, {
      projectID: "project-a",
      host: "https://custom.example",
      analytics: false,
      initialData: { items, totalCount: items.length } as ProductListData,
      ...props,
    } as Parameters<typeof ProductList>[0]),
  );
}

/** The `<li>` of a product in server markup. */
function cardOf(html: string, slug: string): string {
  const start = html.lastIndexOf("<li", html.indexOf(`href="/p/${slug}"`));
  return html.slice(start, html.indexOf("</li>", start) + 5);
}

function attr(html: string, name: string): string | undefined {
  return new RegExp(`${name}="([^"]*)"`).exec(html)?.[1];
}

describe("PublicListProductSchema badges", () => {
  it("parses badges and leaves them out when missing", () => {
    const parsed = BitsnapModels.PublicListProductSchema.parse({
      ...product(1, { compareAtPrice: 10000 }),
      badges: [sale, isNew],
    });
    assert.deepEqual(parsed.badges, [sale, isNew]);
    assert.equal(BitsnapModels.PublicListProductSchema.parse(product(2)).badges, undefined);
  });

  it("accepts unknown keys and kinds, maps unknown tones to neutral, drops bad entries", () => {
    const parsed = BitsnapModels.PublicListProductSchema.parse({
      ...product(1),
      badges: [
        { key: "bestseller", label: "Hit", tone: "gold", kind: "manual" },
        { key: "featured", label: "Polecamy", tone: "info" },
        { key: "", label: "x", tone: "info", kind: "auto" },
        { key: "new", label: "  ", tone: "new", kind: "auto" },
        "nope",
        null,
      ],
    });
    assert.deepEqual(parsed.badges, [
      { key: "bestseller", label: "Hit", tone: "neutral", kind: "manual" },
      { key: "featured", label: "Polecamy", tone: "info", kind: "auto" },
    ]);
  });

  it("drops a malformed or empty list instead of failing the item", () => {
    for (const badges of ["sale", { key: "sale" }, [], [{}]]) {
      const parsed = BitsnapModels.PublicListProductSchema.parse({ ...product(1), badges });
      assert.equal(parsed.badges, undefined);
    }
  });

  it("matches the catalog sanitiser, which has no zod", () => {
    const input = [
      { key: "x", label: " New thing ", tone: "glow" },
      { key: "sale", label: "-10%", tone: "sale", kind: "auto" },
      { label: "no key" },
    ];
    assert.deepEqual(
      sanitizeBadges(input),
      BitsnapModels.PublicListBadgesSchema.parse(input),
    );
    assert.equal(sanitizeBadges([]), undefined);
    assert.equal(sanitizeBadges({}), undefined);
  });
});

describe("cardBadges and discountPercent", () => {
  it("never keeps sale when the card shows no reference price", () => {
    const badges = [sale, isNew] as unknown as PublicListProduct["badges"];
    assert.deepEqual(
      cardBadges({ badges }, false).map((b) => b.key),
      ["new"],
    );
    assert.deepEqual(
      cardBadges({ badges }, true).map((b) => b.key),
      ["sale", "new"],
    );
  });

  it("floors on minor units like the server", () => {
    assert.equal(discountPercent(7100, 10000), 29);
    assert.equal(discountPercent(7550, 10000), 24);
    assert.equal(discountPercent(9960, 10000), 0);
  });
});

describe("ProductList badges", () => {
  it("keeps cards without a discount byte-identical to 1.38.0 (goldens)", () => {
    // The goldens hold every card variant; only slug-2 is discounted.
    for (const [name, props] of [
      ["product-list-pl.html", {}],
      ["product-list-en-dark.html", { locale: "en-US", appearance: { theme: "dark" } }],
    ] as const) {
      const golden = readFileSync(join(GOLDEN_DIR, name), "utf8");
      const items = [1, 3, 4, 5].map((n) =>
        ({
          id: `prod${n}`,
          cartItemId: `var${n}`,
          uniqueSlug: `slug-${n}`,
          name: `Product ${n}`,
          shortDescription: n % 2 === 0 ? "Soft cotton" : null,
          image:
            n % 3 === 0
              ? null
              : { url: `https://cdn.example/${n}.jpg`, thumbnailUrl: `https://cdn.example/${n}-t.jpg` },
          price: 1000 * n,
          currency: "PLN",
          compareAtPrice: null,
          priceFrom: false,
          variantCount: 1,
          isRecurring: n === 4,
          available: n !== 3,
          addToCart: n !== 4,
          ...(n === 5 ? { has3d: true } : {}),
        }) as PublicListProduct,
      );
      const html = render(items, props);
      for (const n of [1, 3, 4, 5]) {
        assert.equal(cardOf(html, `slug-${n}`), cardOf(golden, `slug-${n}`), `${name} slug-${n}`);
      }
      assert.doesNotMatch(html, /lowestPriceCaption|data-bitsnap-products-slot="badges"/);
    }
  });

  it("shows the 30-day caption under every discounted price, with or without badges", () => {
    const html = render([
      product(1, { compareAtPrice: 10000 }),
      product(2, { compareAtPrice: 10000, badges: [sale] }),
    ]);
    for (const slug of ["slug-1", "slug-2"]) {
      const card = cardOf(html, slug);
      assert.match(
        card,
        /<del[^>]*>100,00\s?zł<\/del><\/p><p data-bitsnap-products-slot="lowestPriceCaption"[^>]*>Najniższa cena z 30 dni przed obniżką<\/p>/,
      );
    }
    const en = render([product(1, { compareAtPrice: 10000 })], { locale: "en" });
    assert.match(en, />Lowest price in the 30 days before the discount</);
  });

  it("announces the 30-day meaning once: sr-only label before the struck price, visible caption hidden", () => {
    const card = cardOf(render([product(1, { compareAtPrice: 10000 })]), "slug-1");
    assert.match(
      card,
      /<span class="sr-only">Najniższa cena z 30 dni przed obniżką<!-- -->: <\/span><del/,
    );
    assert.match(card, /slot="lowestPriceCaption"[^>]*aria-hidden="true"/);
    assert.doesNotMatch(card, /Cena przed obniżką/);
    // Read by assistive technology exactly once (the caption is aria-hidden).
    assert.equal(card.split("Najniższa cena z 30 dni przed obniżką").length - 1, 2);
  });

  it("announces each fact of a sale card once: the 30-day price in the link name, the percent in the description", () => {
    const card = cardOf(
      render([product(1, { compareAtPrice: 10000, badges: [sale] })]),
      "slug-1",
    );
    const link = card.slice(card.indexOf("<a"), card.indexOf("</a>"));
    // What assistive technology reads as the link name: its content without
    // aria-hidden subtrees (the visible caption).
    const linkName = link.replace(/<p[^>]*aria-hidden="true"[^>]*>.*?<\/p>/g, "");
    assert.equal(linkName.split("Najniższa cena z 30 dni przed obniżką").length - 1, 1);
    const ids = (attr(card, "aria-describedby") ?? "").split(" ");
    assert.equal(ids.length, 1);
    const description = new RegExp(`id="${ids[0]}" hidden="">([^<]*)<`).exec(card)?.[1];
    assert.equal(description, "Obniżka 25%");
    assert.doesNotMatch(description ?? "", /30 dni|najniższ/i);
  });

  for (const [locale, label, override, expected] of [
    ["pl", "-25% do 12.12", undefined, "Obniżka 25% do 12.12"],
    ["en", "-25% until 12 Dec 2027", undefined, "25% off until 12 Dec 2027"],
    ["en", "-25% until 12 Dec", "Save {percent}%", "Save 25% until 12 Dec"],
    ["en", "-25%", "Save {percent}%", "Save 25%"],
  ] as const) {
    it(`describes the sale once as "${expected}"`, () => {
      const item = product(1, { compareAtPrice: 10000, badges: [{ ...sale, label }] });
      const card = cardOf(render([item], {
        locale,
        texts: override ? { saleBadgeDescription: override } : undefined,
      }), "slug-1");
      const ids = attr(card, "aria-describedby")?.split(" ");
      assert.equal(ids?.length, 1);
      assert.ok(card.includes(`id="${ids[0]}" hidden="">${expected}</span>`));
      assert.ok(card.includes(`data-kind="auto">${label}<span`));
      assert.match(card, /slot="badges"[^>]*aria-hidden="true"/);
    });
  }

  it("wraps a discounted price line with a column gap, so the struck price never keeps an indent", () => {
    const card = cardOf(
      render([product(1, { compareAtPrice: 10000, priceFrom: true, variantCount: 3 })]),
      "slug-1",
    );
    assert.match(card, /slot="price" class="[^"]*\bflex flex-wrap items-baseline gap-x-2\b[^"]*"/);
    assert.match(card, /slot="comparePrice" class="text-sm font-normal"/);
    assert.doesNotMatch(card, /\bml-2\b|inline-block/);
  });

  it("renders a stack with data attributes and describes the link with the badge ids", () => {
    const card = cardOf(
      render([product(1, { compareAtPrice: 10000, badges: [sale, isNew] })]),
      "slug-1",
    );
    assert.match(card, /data-bitsnap-products-slot="badges"[^>]*aria-hidden="true"/);
    assert.match(card, /data-key="sale" data-tone="sale" data-kind="auto">-25%</);
    assert.match(card, /data-key="new" data-tone="new" data-kind="auto">Nowość</);
    assert.match(card, /hidden="">Obniżka 25%</);

    const describedBy = attr(card, "aria-describedby");
    assert.ok(describedBy);
    const ids = describedBy.split(" ");
    assert.equal(ids.length, 2);
    for (const id of ids) {
      assert.ok(card.includes(`id="${id}"`), `missing element #${id}`);
    }
    // The sale points at its description, the other badge at itself.
    assert.match(card, new RegExp(`id="${ids[0]}" hidden=""`));
    assert.match(card, new RegExp(`id="${ids[1]}" data-key="new"`));
    // Badges sit outside the card link.
    const link = card.slice(card.indexOf("<a"), card.indexOf("</a>"));
    assert.doesNotMatch(link, /badgeItem/);
  });

  it("never draws sale on a card without compareAtPrice", () => {
    const card = cardOf(render([product(1, { badges: [sale, isNew] })]), "slug-1");
    assert.doesNotMatch(card, /data-key="sale"|-25%|lowestPriceCaption/);
    assert.match(card, /data-key="new"/);
    const quote = cardOf(
      render([product(2, { compareAtPrice: 10000, quoteOnly: true, badges: [sale] })]),
      "slug-2",
    );
    assert.doesNotMatch(quote, /data-key="sale"|badges/);
  });

  it("puts the status chip in the stack, and drops it for sold_out or coming_soon", () => {
    const html = render([
      product(1, { available: false, badges: [soldOut] }),
      product(2, { available: false, badges: [comingSoon] }),
      product(3, { available: false, badges: [isNew] }),
      product(4, { isRecurring: true, addToCart: false, badges: [isNew] }),
    ]);
    assert.doesNotMatch(cardOf(html, "slug-1"), /data-kind="unavailable"/);
    assert.doesNotMatch(cardOf(html, "slug-2"), /data-kind="unavailable"/);
    const unavailable = cardOf(html, "slug-3");
    assert.match(
      unavailable,
      /aria-hidden="true"><span data-bitsnap-products-slot="badge" class="max-w-full truncate px-2 py-0.5 text-xs font-medium" id="([^"]+)" data-kind="unavailable">Niedostępny<\/span><span data-bitsnap-products-slot="badgeItem"/,
    );
    const statusId = /data-kind="unavailable"/.test(unavailable)
      ? /id="([^"]+)" data-kind="unavailable"/.exec(unavailable)?.[1]
      : undefined;
    assert.ok(attr(unavailable, "aria-describedby")?.startsWith(`${statusId} `));
    assert.match(cardOf(html, "slug-4"), /data-kind="subscription">Subskrypcja</);
  });

  it("keeps the 3D chip top-right and narrows the stack next to it", () => {
    const card = cardOf(
      render([product(1, { has3d: true, compareAtPrice: 10000, badges: [sale, isNew] })]),
      "slug-1",
    );
    assert.match(card, /slot="badges" class="pointer-events-none absolute left-3 top-3 [^"]*right-16"/);
    assert.match(card, /slot="model3dBadge" class="absolute right-3 top-3/);
  });

  it("applies seller overrides to the status chip in both modes and to the new slots", () => {
    const appearance = {
      elements: {
        badge: { className: "seller-badge" },
        badges: { className: "seller-stack" },
        badgeItem: { className: "seller-item" },
        lowestPriceCaption: { className: "seller-caption" },
      },
    };
    const html = render(
      [
        product(1, { available: false }),
        product(2, { available: false, compareAtPrice: 10000, badges: [isNew] }),
      ],
      { appearance },
    );
    assert.match(cardOf(html, "slug-1"), /class="absolute left-3 top-3 px-2 py-0.5 text-xs font-medium seller-badge"/);
    const stacked = cardOf(html, "slug-2");
    assert.match(stacked, /class="[^"]*seller-stack"/);
    assert.match(stacked, /slot="badge" class="[^"]*seller-badge"/);
    assert.match(stacked, /slot="badgeItem" class="[^"]*seller-item"/);
    assert.match(stacked, /class="[^"]*seller-caption"/);
  });

  it("hands renderItem the product badges and the badges the card would draw", () => {
    const seen: Array<{ product: PublicListProduct; context: ProductListItemContext }> = [];
    render(
      [
        product(1, { compareAtPrice: 10000, badges: [sale, isNew] }),
        product(2, { badges: [sale, isNew] }),
      ],
      {
        renderItem: (p: PublicListProduct, context: ProductListItemContext) => {
          seen.push({ product: p, context });
          return p.name;
        },
      },
    );
    assert.equal(seen[0]?.product.badges?.length, 2);
    assert.deepEqual(seen[0]?.context.badges.map((b) => b.key), ["sale", "new"]);
    assert.equal(seen[1]?.product.badges?.length, 2);
    assert.deepEqual(seen[1]?.context.badges.map((b) => b.key), ["new"]);
  });
});

/** WCAG 2.x relative luminance of a `#rrggbb` color. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const TONES = ["Neutral", "Info", "New", "Sale", "Warning"] as const;

function tonePair(theme: "light" | "dark", tone: (typeof TONES)[number]): [string, string] {
  if (tone === "Neutral") {
    const preset = PRODUCT_LIST_THEME_PRESETS[theme];
    return [preset.badgeBackground!, preset.badgeForeground!];
  }
  const preset = PRODUCT_LIST_BADGE_TONE_PRESETS[theme];
  return [preset[`badge${tone}Background`], preset[`badge${tone}Foreground`]];
}

describe("badge tone contrast", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const tone of TONES) {
      it(`${theme} ${tone.toLowerCase()} reaches 4.5:1`, () => {
        const [background, foreground] = tonePair(theme, tone);
        const ratio = contrast(background, foreground);
        assert.ok(ratio >= 4.5, `${theme} ${tone}: ${ratio.toFixed(2)}:1`);
      });
    }
  }

  it("has a variable per tone and stylesheet fallbacks equal to the presets", () => {
    const css = readFileSync(
      join(process.cwd(), "src/components/products/products.css"),
      "utf8",
    );
    for (const theme of ["light", "dark"] as const) {
      for (const tone of TONES.slice(1)) {
        const selector =
          theme === "dark"
            ? `[data-bitsnap-products].dark [data-bitsnap-products-slot="badgeItem"][data-tone="${tone.toLowerCase()}"]`
            : `[data-bitsnap-products] [data-bitsnap-products-slot="badgeItem"][data-tone="${tone.toLowerCase()}"]`;
        const start = css.indexOf(`${selector} {`);
        assert.ok(start >= 0, `missing rule ${selector}`);
        const rule = css.slice(start, css.indexOf("}", start));
        const [background, foreground] = tonePair(theme, tone);
        for (const [token, value] of [
          [`badge${tone}Background`, background],
          [`badge${tone}Foreground`, foreground],
        ] as const) {
          const variable = PRODUCT_LIST_TOKEN_VARIABLES[token];
          assert.ok(rule.includes(`var(${variable}, ${value})`), `${theme} ${token}`);
        }
      }
    }
  });
});
