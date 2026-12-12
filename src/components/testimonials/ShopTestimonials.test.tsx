import assert from "node:assert/strict";
import { afterEach, before, describe, it } from "node:test";
import { setupReactPage, teardownReactPage } from "@/src/analytics/react-testing";
import type { ShopTestimonial, ShopTestimonialsResponse } from "./fetch.ts";

const page = setupReactPage();

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let ShopTestimonials: typeof import("./ShopTestimonials.tsx").ShopTestimonials;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  ({ ShopTestimonials } = await import("./ShopTestimonials.tsx"));
});

const originalFetch = globalThis.fetch;
const roots: Array<{ unmount: () => void }> = [];

afterEach(async () => {
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

function review(n: number, extra: Partial<ShopTestimonial> = {}): ShopTestimonial {
  return {
    id: `t${n}`,
    customerName: `Buyer ${n}`,
    isAnonymous: false,
    images: [],
    rating: 5,
    message: `Review ${n}`,
    createdAt: "2026-12-01T10:00:00.000Z",
    verifiedPurchase: false,
    reviewedProducts: [{ productId: "p1", productName: "Kubek" }],
    ...extra,
  };
}

const summary = { count: 5, averageRating: 4.6, countsByRating: [{ rating: 5, count: 3 }] };

/** Serves 5 reviews, `limit` at a time, and records the URLs. */
function mockFetch(options: { fail?: () => boolean } = {}) {
  const urls: URL[] = [];
  const all = [1, 2, 3, 4, 5].map((n) => review(n));
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input);
    urls.push(url);
    if (options.fail?.()) {
      return new Response(null, { status: 500 });
    }
    const limit = Number(url.searchParams.get("limit"));
    const offset = Number(url.searchParams.get("offset"));
    const body: ShopTestimonialsResponse = {
      testimonials: all.slice(offset, offset + limit),
      totalCount: all.length,
      summary,
    };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return urls;
}

async function mount(element: React.ReactElement) {
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => root.render(element));
  await settle();
  return container;
}

async function settle() {
  await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

const cards = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-bitsnap-testimonials-slot="card"]'));
const buttonNamed = (container: HTMLElement, text: string) =>
  Array.from(container.querySelectorAll("button")).find((b) => b.textContent === text);

function key(target: EventTarget, keyName: string, init: KeyboardEventInit = {}) {
  target.dispatchEvent(new page.win.KeyboardEvent("keydown", { key: keyName, bubbles: true, ...init }));
}

describe("ShopTestimonials", () => {
  it("fetches the first page from the host with limit, offset and product", async () => {
    const urls = mockFetch();
    const container = await mount(
      <ShopTestimonials projectID="proj" host="https://shop.example.test/" limit={2} productID="p1" />,
    );
    assert.equal(urls.length, 1);
    assert.equal(urls[0].origin, "https://shop.example.test");
    assert.equal(urls[0].pathname, "/api/integrations/proj/public-commerce/testimonials");
    assert.equal(urls[0].searchParams.get("limit"), "2");
    assert.equal(urls[0].searchParams.get("offset"), "0");
    assert.equal(urls[0].searchParams.get("product"), "p1");
    assert.equal(cards(container).length, 2);
    assert.match(container.textContent ?? "", /4,6/);
    assert.match(container.textContent ?? "", /5 opinii/);
  });

  it("uses initialData without a request; show more appends and hides when all are loaded", async () => {
    const urls = mockFetch();
    const container = await mount(
      <ShopTestimonials
        projectID="proj"
        host="https://shop.example.test"
        limit={2}
        initialData={{ testimonials: [review(1), review(2)], totalCount: 5, summary }}
      />,
    );
    assert.equal(urls.length, 0, "the first page comes from initialData");
    assert.equal(cards(container).length, 2);

    await React.act(async () => buttonNamed(container, "Pokaż więcej")!.click());
    await settle();
    assert.equal(urls.length, 1);
    assert.equal(urls[0].searchParams.get("offset"), "2");
    assert.equal(cards(container).length, 4);
    assert.equal(page.win.document.activeElement, cards(container)[2], "focus moves to the first new review");

    await React.act(async () => buttonNamed(container, "Pokaż więcej")!.click());
    await settle();
    assert.equal(urls[1].searchParams.get("offset"), "4");
    assert.equal(cards(container).length, 5);
    assert.equal(buttonNamed(container, "Pokaż więcej"), undefined);
    assert.deepEqual(
      cards(container).map((c) => c.querySelector('[data-bitsnap-testimonials-slot="message"]')?.textContent),
      ["Review 1", "Review 2", "Review 3", "Review 4", "Review 5"],
    );
  });

  it("never shows the real name of an anonymous review", async () => {
    mockFetch();
    const container = await mount(
      <ShopTestimonials
        projectID="proj"
        locale="en"
        initialData={{
          testimonials: [
            { ...review(1), isAnonymous: true, customerName: "Jan Kowalski", photoUrl: "https://cdn.example/jan.jpg" },
          ],
          totalCount: 1,
          summary: { count: 1, averageRating: 5, countsByRating: [] },
        }}
      />,
    );
    assert.doesNotMatch(container.innerHTML, /Kowalski|jan\.jpg/);
    assert.equal(
      container.querySelector('[data-bitsnap-testimonials-slot="author"]')?.textContent,
      "Anonymous",
    );
    assert.match(container.textContent ?? "", /1 review/);
  });

  it("renders stars, the verified badge, the reply and keeps line breaks", async () => {
    mockFetch();
    const container = await mount(
      <ShopTestimonials
        projectID="proj"
        initialData={{
          testimonials: [
            review(1, {
              rating: 4,
              verifiedPurchase: true,
              message: "Linia 1\nLinia 2",
              reviewedProducts: [
                { productId: "p1", productName: "Kubek", productImageUrl: "https://cdn.example/k.jpg" },
                { productId: "p2", productName: "Talerz" },
              ],
              reply: { message: "Dziękujemy!", authorName: "Sklep Ola", createdAt: "2026-12-02T00:00:00.000Z" },
            }),
            review(2, { rating: 0 }),
          ],
          totalCount: 2,
          summary,
        }}
      />,
    );
    const [first, second] = cards(container);
    assert.equal(first.querySelector('[role="img"]')?.getAttribute("aria-label"), "4 z 5");
    assert.equal(second.querySelector('[data-bitsnap-testimonials-slot="stars"]'), null, "rating 0: no stars");
    assert.match(first.textContent ?? "", /Zweryfikowany zakup/);
    assert.equal(second.querySelector('[data-bitsnap-testimonials-slot="badge"]'), null);
    assert.equal(first.querySelector('[data-bitsnap-testimonials-slot="message"]')?.textContent, "Linia 1\nLinia 2");
    assert.equal(first.querySelector("img")?.getAttribute("src"), "https://cdn.example/k.jpg");
    assert.match(first.textContent ?? "", /\+1/);
    assert.match(first.querySelector('[data-bitsnap-testimonials-slot="reply"]')?.textContent ?? "", /Sklep Ola.*Dziękujemy!/);
    assert.equal(first.querySelector("time")?.textContent, "1 grudnia 2026");
  });

  it("hides the average when there are no reviews and shows the empty state", async () => {
    mockFetch();
    const container = await mount(
      <ShopTestimonials
        projectID="proj"
        initialData={{ testimonials: [], totalCount: 0, summary: { count: 0, countsByRating: [] } }}
      />,
    );
    assert.equal(container.querySelector('[data-bitsnap-testimonials-slot="average"]'), null);
    assert.match(container.textContent ?? "", /Nie ma jeszcze opinii/);
  });

  it("opens photos in an accessible lightbox: arrows, buttons, Esc, focus back", async () => {
    mockFetch();
    const images = ["https://cdn.example/1.jpg", "https://cdn.example/2.jpg", "https://cdn.example/3.jpg"];
    const container = await mount(
      <ShopTestimonials
        projectID="proj"
        initialData={{ testimonials: [review(1, { images })], totalCount: 1, summary }}
      />,
    );
    const thumbs = container.querySelectorAll<HTMLButtonElement>('[data-bitsnap-testimonials-slot="photo"]');
    assert.equal(thumbs.length, 3);
    assert.equal(thumbs[1].getAttribute("aria-label"), "Powiększ zdjęcie 2 z 3");
    thumbs[1].focus();
    await React.act(async () => thumbs[1].click());

    const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
    assert.ok(dialog);
    assert.equal(dialog.getAttribute("aria-modal"), "true");
    const shown = () => dialog.querySelector('[data-bitsnap-testimonials-slot="lightboxImage"]');
    assert.equal(shown()?.getAttribute("src"), images[1]);
    assert.equal(shown()?.getAttribute("alt"), "Zdjęcie od: Buyer 1, 2 z 3");
    assert.equal(page.win.document.activeElement?.getAttribute("aria-label"), "Zamknij");

    await React.act(async () => key(dialog, "ArrowRight"));
    assert.equal(shown()?.getAttribute("src"), images[2]);
    await React.act(async () => key(dialog, "ArrowRight"));
    assert.equal(shown()?.getAttribute("src"), images[0], "wraps around");
    await React.act(async () => key(dialog, "ArrowLeft"));
    assert.equal(shown()?.getAttribute("src"), images[2]);
    await React.act(async () =>
      (dialog.querySelector('button[aria-label="Poprzednie zdjęcie"]') as HTMLButtonElement).click(),
    );
    assert.equal(shown()?.getAttribute("src"), images[1]);

    await React.act(async () => key(dialog, "Escape"));
    await settle();
    assert.equal(container.querySelector('[role="dialog"]'), null);
    assert.equal(page.win.document.activeElement, thumbs[1], "focus returns to the thumbnail");
  });

  it("shows the error state and retries", async () => {
    let failing = true;
    const urls = mockFetch({ fail: () => failing });
    const container = await mount(<ShopTestimonials projectID="proj" host="https://shop.example.test" />);
    assert.equal(urls.length, 1);
    assert.ok(container.querySelector('[role="alert"]'));
    assert.match(container.textContent ?? "", /Nie udało się załadować opinii/);

    failing = false;
    await React.act(async () => buttonNamed(container, "Spróbuj ponownie")!.click());
    await settle();
    assert.equal(urls.length, 2);
    assert.equal(container.querySelector('[role="alert"]'), null);
    assert.equal(cards(container).length, 5);
  });

  it("keeps loaded reviews when the next page fails, and retries that page", async () => {
    let failing = true;
    const urls = mockFetch({ fail: () => failing });
    const container = await mount(
      <ShopTestimonials
        projectID="proj"
        host="https://shop.example.test"
        limit={2}
        initialData={{ testimonials: [review(1), review(2)], totalCount: 5, summary }}
      />,
    );
    await React.act(async () => buttonNamed(container, "Pokaż więcej")!.click());
    await settle();
    assert.equal(cards(container).length, 2);
    assert.match(container.textContent ?? "", /Nie udało się załadować kolejnych opinii/);

    failing = false;
    await React.act(async () => buttonNamed(container, "Spróbuj ponownie")!.click());
    await settle();
    assert.equal(urls.at(-1)?.searchParams.get("offset"), "2");
    assert.equal(cards(container).length, 4);
  });

  it("supports texts, appearance and slot renderers", async () => {
    mockFetch();
    const container = await mount(
      <ShopTestimonials
        projectID="proj"
        className="my-reviews"
        texts={{ heading: "Opinie o sklepie" }}
        appearance={{ theme: "dark", tokens: { ratingStar: "#ff0000" }, elements: { card: { className: "my-card" } } }}
        renderItem={(t, ctx) => <span className="custom">{`${ctx.author}: ${t.message}`}</span>}
        initialData={{ testimonials: [review(1)], totalCount: 1, summary }}
      />,
    );
    const root = container.querySelector<HTMLElement>('[data-bitsnap-testimonials="root"]')!;
    assert.match(root.className, /my-reviews/);
    assert.equal(root.getAttribute("data-bitsnap-testimonials-theme"), "dark");
    assert.equal(root.style.getPropertyValue("--bitsnap-testimonials-rating-star"), "#ff0000");
    assert.match(container.textContent ?? "", /Opinie o sklepie/);
    assert.equal(container.querySelector(".custom")?.textContent, "Buyer 1: Review 1");
    assert.match(cards(container)[0].className, /my-card/);
  });
});

process.on("exit", teardownReactPage);
