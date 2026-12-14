import assert from "node:assert/strict";
import { afterEach, before, describe, it } from "node:test";
import { setupReactPage, teardownReactPage } from "@/src/analytics/react-testing";
import type { GoogleReview, GoogleReviewsData } from "./fetch.ts";

const page = setupReactPage();

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let GoogleReviews: typeof import("./GoogleReviews.tsx").GoogleReviews;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  ({ GoogleReviews } = await import("./GoogleReviews.tsx"));
});

const originalFetch = globalThis.fetch;
const roots: Array<{ unmount: () => void }> = [];

afterEach(async () => {
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

function review(n: number, extra: Partial<GoogleReview> = {}): GoogleReview {
  return {
    reviewID: `r${n}`,
    authorName: `Autor ${n}`,
    authorPhotoUrl: `https://lh3.googleusercontent.com/${n}.jpg`,
    isAnonymous: false,
    starRating: 5,
    comment: `Opinia ${n}`,
    createTime: "2026-12-01T10:00:00.000Z",
    updateTime: "2026-12-01T10:00:00.000Z",
    reply: null,
    ...extra,
  };
}

function data(extra: Partial<GoogleReviewsData> = {}): GoogleReviewsData {
  return {
    locationTitle: "Drugi Sort",
    mapsUri: "https://maps.google.com/?cid=1",
    averageRating: 4.8,
    totalReviewCount: 123,
    fetchedAt: "2026-12-14T08:00:00.000Z",
    reviews: [review(1), review(2)],
    ...extra,
  };
}

/** Answers with `body` and records the URLs. */
function mockFetch(body: () => Response) {
  const urls: URL[] = [];
  globalThis.fetch = (async (input: string) => {
    urls.push(new URL(input));
    return body();
  }) as typeof fetch;
  return urls;
}

const json = (value: unknown) => () => new Response(JSON.stringify(value), { status: 200 });

async function mount(element: React.ReactElement) {
  const container = page.win.document.createElement("div");
  page.win.document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => root.render(element));
  await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return container;
}

const slot = (container: Element, name: string) =>
  container.querySelector(`[data-bitsnap-google-reviews-slot="${name}"]`);
const slots = (container: Element, name: string) =>
  Array.from(container.querySelectorAll(`[data-bitsnap-google-reviews-slot="${name}"]`));

describe("GoogleReviews", () => {
  it("fetches from the host with the limit and renders the attributed block", async () => {
    const urls = mockFetch(json({ googleReviews: data() }));
    const container = await mount(<GoogleReviews projectID="proj" host="https://shop.example.test/" limit={3} />);
    assert.equal(urls.length, 1);
    assert.equal(urls[0].origin, "https://shop.example.test");
    assert.equal(urls[0].pathname, "/api/integrations/proj/public-commerce/google-reviews");
    assert.equal(urls[0].searchParams.get("limit"), "3");

    const root = container.querySelector<HTMLElement>('[data-bitsnap-google-reviews="root"]');
    assert.ok(root);
    assert.equal(root.tagName, "SECTION");
    assert.ok(root.classList.contains("ph-no-capture"));
    const heading = slot(container, "heading");
    assert.equal(heading?.tagName, "H2");
    assert.equal(heading?.textContent, "Opinie z Google");
    assert.equal(root.getAttribute("aria-labelledby"), heading?.id);
    assert.equal(slot(container, "average")?.textContent, "4,8");
    assert.equal(slot(container, "count")?.textContent, "123 opinie w Google");
    assert.equal(
      slot(container, "summary")?.querySelector('[role="img"]')?.getAttribute("aria-label"),
      "Średnia ocena 4,8 z 5",
    );
    assert.equal(slot(container, "list")?.tagName, "UL");
    assert.equal(slots(container, "card").length, 2);
    assert.equal(container.querySelector('script[type="application/ld+json"]'), null);
    assert.doesNotMatch(container.innerHTML, /itemprop|itemscope|schema\.org/);
  });

  it("links to mapsUri in a new tab with noopener noreferrer", async () => {
    mockFetch(json({}));
    const container = await mount(<GoogleReviews projectID="proj" initialData={data()} />);
    const link = slot(container, "mapsLink") as HTMLAnchorElement | null;
    assert.ok(link);
    assert.equal(link.getAttribute("href"), "https://maps.google.com/?cid=1");
    assert.equal(link.getAttribute("target"), "_blank");
    assert.equal(link.getAttribute("rel"), "noopener noreferrer");
    assert.match(link.textContent ?? "", /^Zobacz w Google/);
    assert.match(link.textContent ?? "", /otwiera się w nowej karcie/);
  });

  it("has no link when mapsUri is absent", async () => {
    const container = await mount(<GoogleReviews projectID="proj" initialData={data({ mapsUri: null })} />);
    assert.equal(slot(container, "mapsLink"), null);
    assert.equal(container.querySelector("a"), null);
    assert.ok(slot(container, "heading"));
  });

  it("renders nothing for null, on an error, and while loading", async () => {
    const empty = await mount(<GoogleReviews projectID="proj" initialData={null} />);
    assert.equal(empty.innerHTML, "");

    mockFetch(json({ googleReviews: null }));
    const fetchedNull = await mount(<GoogleReviews projectID="proj" />);
    assert.equal(fetchedNull.innerHTML, "");

    mockFetch(() => new Response(null, { status: 500 }));
    const failed = await mount(<GoogleReviews projectID="proj" />);
    assert.equal(failed.innerHTML, "");

    globalThis.fetch = (() => new Promise<Response>(() => {})) as typeof fetch;
    const loading = await mount(<GoogleReviews projectID="proj" />);
    assert.equal(loading.innerHTML, "");
  });

  it("renders nothing when there are no reviews and no rating", async () => {
    const container = await mount(
      <GoogleReviews
        projectID="proj"
        initialData={data({ reviews: [], averageRating: null, totalReviewCount: 0 })}
      />,
    );
    assert.equal(container.innerHTML, "");
  });

  it("shows an author's photo without a referrer, lazily, and falls back to the initial", async () => {
    const container = await mount(
      <GoogleReviews projectID="proj" initialData={data({ reviews: [review(1), review(2, { authorPhotoUrl: null })] })} />,
    );
    const [first, second] = slots(container, "card");
    const img = first.querySelector("img");
    assert.ok(img);
    assert.equal(img.getAttribute("referrerpolicy"), "no-referrer");
    assert.equal(img.getAttribute("loading"), "lazy");
    assert.equal(img.getAttribute("alt"), "");
    assert.equal(slot(first, "author")?.textContent, "Autor 1");
    assert.equal(second.querySelector("img"), null);
    assert.equal(slot(second, "avatar")?.textContent, "A");

    await React.act(async () => img.dispatchEvent(new page.win.Event("error")));
    assert.equal(first.querySelector("img"), null, "a broken photo becomes the initial");
    assert.equal(slot(first, "avatar")?.textContent, "A");
  });

  it("shows an anonymous review as Anonim, without a name or photo", async () => {
    const container = await mount(
      <GoogleReviews
        projectID="proj"
        initialData={data({
          reviews: [review(1, { isAnonymous: true, authorName: "Jan Kowalski", authorPhotoUrl: "https://x/jan.jpg" })],
        })}
      />,
    );
    assert.doesNotMatch(container.innerHTML, /Kowalski|jan\.jpg/);
    assert.equal(slot(container, "author")?.textContent, "Anonim");
    assert.equal(slot(container, "card")?.querySelector("img"), null);
  });

  it("shows stars, the date and the comment of each review", async () => {
    const container = await mount(
      <GoogleReviews
        projectID="proj"
        initialData={data({
          reviews: [
            review(1, { starRating: 4, comment: "Linia 1\nLinia 2", updateTime: "2026-12-05T10:00:00.000Z" }),
            review(2, { comment: "" }),
          ],
        })}
      />,
    );
    const [first, second] = slots(container, "card");
    assert.equal(first.querySelector('[role="img"]')?.getAttribute("aria-label"), "Ocena 4 z 5");
    assert.equal(first.querySelector("time")?.textContent, "5 grudnia 2026");
    assert.equal(first.querySelector("time")?.getAttribute("datetime"), "2026-12-05T10:00:00.000Z");
    assert.equal(slot(first, "comment")?.textContent, "Linia 1\nLinia 2");
    assert.equal(slot(second, "comment"), null, "a rating without text has no comment");
  });

  it("cuts a long comment with Pokaż więcej and expands it", async () => {
    const long = "Bardzo dobry sklep. ".repeat(20);
    const container = await mount(
      <GoogleReviews projectID="proj" initialData={data({ reviews: [review(1, { comment: long }), review(2)] })} />,
    );
    const [first, second] = slots(container, "card");
    const comment = slot(first, "comment")!;
    const toggle = slot(first, "commentToggle") as HTMLButtonElement;
    assert.ok(comment.hasAttribute("data-clamped"));
    assert.equal(comment.textContent, long.trim(), "the whole text is in the DOM");
    assert.equal(toggle.textContent, "Pokaż więcej");
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(toggle.getAttribute("aria-controls"), comment.id);
    await React.act(async () => toggle.click());
    assert.equal(comment.hasAttribute("data-clamped"), false);
    assert.equal(toggle.textContent, "Pokaż mniej");
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.equal(slot(second, "commentToggle"), null, "a short comment has no button");
  });

  it("shows the owner's reply by default and hides it with showReplies={false}", async () => {
    const initialData = data({
      reviews: [review(1, { reply: { comment: "Dziękujemy!", updateTime: "2026-12-02T10:00:00.000Z" } })],
    });
    const shown = await mount(<GoogleReviews projectID="proj" initialData={initialData} />);
    assert.equal(slot(shown, "replyLabel")?.textContent, "Odpowiedź właściciela");
    assert.equal(slot(shown, "replyComment")?.textContent, "Dziękujemy!");

    const hidden = await mount(<GoogleReviews projectID="proj" initialData={initialData} showReplies={false} />);
    assert.equal(slot(hidden, "reply"), null);
    assert.doesNotMatch(hidden.textContent ?? "", /Dziękujemy/);
  });

  it("supports English, texts, appearance and className", async () => {
    const container = await mount(
      <GoogleReviews
        projectID="proj"
        locale="en"
        className="my-google"
        texts={{ mapsLink: "All reviews on Google" }}
        appearance={{ theme: "dark", tokens: { ratingStar: "#ff0000" }, elements: { card: { className: "my-card" } } }}
        initialData={data({ totalReviewCount: 1, reviews: [review(1, { isAnonymous: true, authorName: "" })] })}
      />,
    );
    const root = container.querySelector<HTMLElement>('[data-bitsnap-google-reviews="root"]')!;
    assert.match(root.className, /my-google/);
    assert.ok(root.classList.contains("ph-no-capture"));
    assert.equal(root.getAttribute("data-bitsnap-google-reviews-theme"), "dark");
    assert.equal(root.style.getPropertyValue("--bitsnap-google-reviews-rating-star"), "#ff0000");
    assert.equal(slot(container, "heading")?.textContent, "Google reviews");
    assert.equal(slot(container, "count")?.textContent, "1 review on Google");
    assert.equal(slot(container, "author")?.textContent, "Anonymous");
    assert.match(slot(container, "mapsLink")?.textContent ?? "", /^All reviews on Google/);
    assert.match(slot(container, "card")!.className, /my-card/);
    assert.equal(slot(container, "average")?.textContent, "4.8");
  });
});

process.on("exit", teardownReactPage);
