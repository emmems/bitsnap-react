import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { resetTracker } from "@/src/analytics/core";
import { setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";

const page = setupReactPage();

// "Next step" goes on only after every price was on screen for a second (the
// price gate, D18): the tests move this clock instead of waiting.
const realNow = Date.now;
let clockOffset = 0;
Date.now = () => realNow() + clockOffset;
const lookAtCart = () => void (clockOffset += 1500);

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let focusManager: typeof import("@tanstack/react-query").focusManager;
let BitsnapCheckout: typeof import("./BitsnapCart.tsx").default;
let Bitsnap: typeof import("./methods.ts").Bitsnap;
let useCheckoutStore: typeof import("./state.ts").useCheckoutStore;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  ({ focusManager } = await import("@tanstack/react-query"));
  BitsnapCheckout = (await import("./BitsnapCart.tsx")).default;
  ({ Bitsnap } = await import("./methods.ts"));
  ({ useCheckoutStore } = await import("./state.ts"));
});

const product = {
  id: "prod1",
  ownerID: "o",
  name: "Mug",
  description: null,
  price: 2500,
  currency: "PLN",
  metadata: {},
  image_url: null,
  isDeliverable: false,
  variants: [{ id: "var1", name: "Blue", price: 2500, currency: "PLN" }],
};

/** What POST /payment-methods answers with. */
let paymentMethodsResponse: () => Response | Promise<Response>;
let buyUrl = "";
let countries: { name: string; code: string }[] = [];
/** Replaces the successful /buy answer when set. */
let buyAnswer: (() => Response) | undefined;
let paymentMethodsBodies: string[] = [];
let buyBodies: string[] = [];
const roots: Array<{ unmount: () => void }> = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const choiceOf = (methods: string[], manualAccountTypes: string[]) => () =>
  json({ success: true, choice: { methods, manualAccountTypes } });

const originalError = console.error;
const originalWarn = console.warn;
beforeEach(() => {
  resetTracker();
  page.win.localStorage.clear();
  page.win.localStorage.setItem("checkout", JSON.stringify({ products: [] }));
  useCheckoutStore.setState({ isCartVisible: false, numberOfProductsInCart: 0, notice: undefined });
  paymentMethodsBodies = [];
  buyBodies = [];
  buyUrl = "https://bitsnap.pl/payment/common/p/o";
  buyAnswer = undefined;
  countries = [{ name: "Polska", code: "PL" }];
  paymentMethodsResponse = () => json({ success: true, choice: null });
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/public-commerce/products")) return json({ success: true, result: [product] });
    if (url.includes("/public-commerce/countries")) return json(countries);
    if (url.includes("/public-commerce/payment-methods")) {
      paymentMethodsBodies.push(String(init?.body));
      return paymentMethodsResponse();
    }
    if (url.includes("/public-commerce/buy")) {
      buyBodies.push(String(init?.body));
      return buyAnswer?.() ?? json({ url: buyUrl, sessionID: "s" });
    }
    if (init?.method === "POST" && url.endsWith("/e")) return new Response(null, { status: 202 });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  console.error = () => {};
  console.warn = () => {};
});

afterEach(async () => {
  console.error = originalError;
  console.warn = originalWarn;
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
  resetTracker();
});

const settle = () => React.act(async () => void (await new Promise((r) => setTimeout(r, 30))));
const doc = () => page.win.document;
const fieldset = () => doc().querySelector<HTMLFieldSetElement>('[data-bitsnap-checkout-slot="paymentMethods"]');
const radios = () => [...doc().querySelectorAll<HTMLInputElement>('[data-bitsnap-checkout-slot="paymentMethodOption"] input[type="radio"]')];
const optionTitles = () =>
  [...doc().querySelectorAll('[data-bitsnap-checkout-slot="paymentMethodOption"] .bsc-method-title')].map((el) => el.textContent);
const errorText = () => doc().querySelector('[data-bitsnap-checkout-slot="error"]')?.textContent;

async function openCart(props: Partial<React.ComponentProps<typeof BitsnapCheckout>> = {}) {
  const container = doc().createElement("div");
  doc().body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => {
    root.render(<BitsnapCheckout projectID={TEST_KEY} locale="pl-PL" analytics={false} {...props} />);
  });
  await React.act(async () => void (await Bitsnap.addProductToCart("var1", 2)));
  await React.act(async () => Bitsnap.showCart());
  await settle();
}

/** What the country selector does: store the country, then read it again (here on a refocus). */
async function changeCountry(code: string) {
  const checkout = JSON.parse(page.win.localStorage.getItem("checkout")!);
  page.win.localStorage.setItem("checkout", JSON.stringify({ ...checkout, country: code }));
  await React.act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  focusManager.setFocused(undefined);
  await settle();
}

async function clickCheckout() {
  lookAtCart();
  const button = doc().querySelector<HTMLButtonElement>('[data-bitsnap-checkout-slot="checkoutButton"]')!;
  await React.act(async () => button.click());
  await settle();
}

describe("payment method choice in the cart", () => {
  it("without a choice shows nothing and sends no paymentMethod; asks with the /buy body", async () => {
    await openCart();
    assert.equal(fieldset(), null);
    assert.equal(paymentMethodsBodies.length, 1);

    await clickCheckout();
    assert.equal(buyBodies.length, 1);
    // Which purchase it is matters only to the order.
    const { purchaseId, acceptedAttemptIds, handOverId, ...buy } = JSON.parse(buyBodies[0]);
    assert.ok(handOverId in JSON.parse(page.win.localStorage.getItem("bitsnap-handed")!), "the order keeps what the cart calls its goods");
    assert.deepEqual([purchaseId, acceptedAttemptIds], [JSON.parse(page.win.localStorage.getItem("bitsnap-purchase")!)[0].id, []]);
    assert.equal("paymentMethod" in buy, false);
    assert.deepEqual(JSON.parse(paymentMethodsBodies[0]), buy);
    assert.equal(paymentMethodsBodies.length, 1, "not asked again on click or re-render");
  });

  it("shows the methods in the seller's order, selects the first and sends it", async () => {
    paymentMethodsResponse = choiceOf(["manual", "online"], ["blik"]);
    await openCart();

    const group = fieldset()!;
    assert.ok(group, "the choice renders");
    const legend = doc().getElementById(group.getAttribute("aria-labelledby")!)!;
    assert.equal(legend.textContent, "Jak chcesz zapłacić?");
    assert.deepEqual(optionTitles(), ["BLIK – przelew na telefon", "Zapłać online"]);
    assert.deepEqual(radios().map((el) => [el.value, el.checked]), [["manual", true], ["online", false]]);
    assert.equal(new Set(radios().map((el) => el.name)).size, 1, "one radio group");
    assert.ok(group.textContent?.includes("cyfrowego kodu"), "BLIK note on the selected manual option");
    const describedBy = doc().getElementById(radios()[0].getAttribute("aria-describedby")!);
    assert.ok(describedBy?.textContent?.includes("po złożeniu zamówienia"));

    await clickCheckout();
    assert.equal(JSON.parse(buyBodies[0]).paymentMethod, "manual");
  });

  it("sends the method the buyer picked", async () => {
    paymentMethodsResponse = choiceOf(["online", "manual"], ["bankTransfer"]);
    await openCart();
    assert.deepEqual(optionTitles(), ["Zapłać online", "Przelew bankowy"]);
    assert.equal(fieldset()!.textContent?.includes("cyfrowego kodu"), false, "no BLIK note without BLIK");

    await React.act(async () => radios()[1].click());
    assert.deepEqual(radios().map((el) => el.checked), [false, true]);
    await clickCheckout();
    assert.equal(JSON.parse(buyBodies[0]).paymentMethod, "manual");
  });

  it("labels both account types and follows the locale and the texts overrides", async () => {
    paymentMethodsResponse = choiceOf(["online", "manual"], ["bankTransfer", "blik"]);
    await openCart();
    assert.deepEqual(optionTitles(), ["Zapłać online", "Przelew lub BLIK na telefon"]);
    await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
    doc().body.innerHTML = "";

    await openCart({ locale: "en-US", texts: { paymentMethodOnline: "Card or BLIK code" } });
    assert.deepEqual(optionTitles(), ["Card or BLIK code", "Bank transfer or BLIK to a phone number"]);
  });

  for (const [name, response] of [
    ["a 500", () => json({ success: false }, 500)],
    ["a 404 of an old backend", () => new Response("{}", { status: 404 })],
    ["a network error", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a malformed answer", () => json({ success: true, choice: { methods: ["online"] } })],
  ] as const) {
    it(`falls back to a plain /buy after ${name}`, async () => {
      paymentMethodsResponse = response;
      await openCart();
      assert.equal(fieldset(), null);
      await clickCheckout();
      assert.equal(buyBodies.length, 1);
      assert.equal("paymentMethod" in JSON.parse(buyBodies[0]), false);
    });
  }

  it("a click before the choice arrives shows the choice instead of buying", async () => {
    let answer!: (response: Response) => void;
    paymentMethodsResponse = () => new Promise<Response>((resolve) => (answer = resolve));
    await openCart();
    assert.equal(fieldset(), null);

    const button = doc().querySelector<HTMLButtonElement>('[data-bitsnap-checkout-slot="checkoutButton"]')!;
    lookAtCart();
    await React.act(async () => button.click());
    await React.act(async () => answer(choiceOf(["online", "manual"], ["blik"])()));
    await settle();
    assert.equal(buyBodies.length, 0, "nothing bought before the buyer saw the choice");
    assert.ok(fieldset(), "the choice is shown");

    await clickCheckout();
    assert.equal(JSON.parse(buyBodies[0]).paymentMethod, "online");
  });

  it("shows cash on delivery last, with its hint, next to online and manual", async () => {
    paymentMethodsResponse = choiceOf(["online", "manual", "cod"], ["bankTransfer"]);
    await openCart();
    assert.deepEqual(optionTitles(), ["Zapłać online", "Przelew bankowy", "Płatność przy odbiorze"]);
    assert.deepEqual(radios().map((el) => [el.value, el.checked]), [
      ["online", true],
      ["manual", false],
      ["cod", false],
    ]);
    const cod = doc().querySelector('[data-payment-method="cod"]')!;
    assert.equal(cod.getAttribute("data-bitsnap-checkout-slot"), "paymentMethodOption", "same card as the others");
    const hint = doc().getElementById(radios()[2].getAttribute("aria-describedby")!);
    assert.equal(hint?.textContent, "Zapłacisz kurierowi gotówką lub kartą, gdy odbierzesz przesyłkę.");
    assert.deepEqual(JSON.parse(paymentMethodsBodies[0]).countries, ["PL"], "asked for the cart's country");
  });

  it("offers a choice of online and cash on delivery alone, in English and with overrides", async () => {
    paymentMethodsResponse = choiceOf(["online", "cod"], []);
    await openCart({ locale: "en-US", texts: { paymentMethodCodDescription: "Pay the courier" } });
    assert.deepEqual(optionTitles(), ["Pay online", "Cash on delivery"]);
    assert.ok(fieldset()!.textContent?.includes("Pay the courier"));
  });

  it("sends cod and keeps the cart with a pending order until the order is placed", async () => {
    paymentMethodsResponse = choiceOf(["online", "manual", "cod"], ["blik"]);
    // The details form of the order: the buyer may still go back or be refused cod there.
    buyUrl = "https://bitsnap.pl/payment/common/hashedP/ord_7";
    await openCart();
    await React.act(async () => radios()[2].click());
    assert.deepEqual(radios().map((el) => el.checked), [false, false, true]);
    assert.equal(fieldset()!.textContent?.includes("cyfrowego kodu"), false, "no BLIK note on cash on delivery");

    await clickCheckout();
    assert.equal(JSON.parse(buyBodies[0]).paymentMethod, "cod");
    assert.equal(JSON.parse(page.win.localStorage.getItem("checkout")!).products.length, 1, "the cart stays");
    const [purchase] = JSON.parse(page.win.localStorage.getItem("bitsnap-purchase")!);
    assert.deepEqual(purchase.orders.map(({ orderId }: { orderId: string }) => orderId), ["ord_7"]);
  });

  it("keeps the choice without cod while a new country is asked for, and buys on one click", async () => {
    countries = [
      { name: "Polska", code: "PL" },
      { name: "Niemcy", code: "DE" },
    ];
    paymentMethodsResponse = choiceOf(["online", "manual", "cod"], ["bankTransfer"]);
    await openCart();
    await React.act(async () => radios()[2].click());

    let answer!: (response: Response) => void;
    paymentMethodsResponse = () => new Promise<Response>((resolve) => (answer = resolve));
    await changeCountry("DE");
    assert.equal(paymentMethodsBodies.length, 2, "asked for the new country");
    assert.deepEqual(JSON.parse(paymentMethodsBodies[1]).countries, ["DE"]);
    assert.deepEqual(
      radios().map((el) => [el.value, el.checked]),
      [["online", true], ["manual", false]],
      "the last choice stays, without cash on delivery",
    );

    await clickCheckout();
    assert.equal(buyBodies.length, 0, "waits for the new answer");
    await React.act(async () => answer(choiceOf(["online", "manual"], ["bankTransfer"])()));
    await settle();
    assert.equal(buyBodies.length, 1, "one click is enough");
    assert.equal(JSON.parse(buyBodies[0]).paymentMethod, "online");
  });

  it("does not send a stale method: a new answer without it is shown first", async () => {
    countries = [
      { name: "Polska", code: "PL" },
      { name: "Niemcy", code: "DE" },
    ];
    paymentMethodsResponse = choiceOf(["manual", "online", "cod"], ["blik"]);
    await openCart();

    let answer!: (response: Response) => void;
    paymentMethodsResponse = () => new Promise<Response>((resolve) => (answer = resolve));
    await changeCountry("DE");
    assert.deepEqual(radios().map((el) => el.value), ["manual", "online"]);

    await clickCheckout();
    await React.act(async () => answer(choiceOf(["online", "cod"], [])()));
    await settle();
    assert.equal(buyBodies.length, 0, "the new choice is shown, not bought");
    assert.deepEqual(radios().map((el) => [el.value, el.checked]), [["online", true], ["cod", false]]);
  });

  it("explains a refused cash on delivery and asks for the methods again", async () => {
    paymentMethodsResponse = choiceOf(["online", "cod"], []);
    buyAnswer = () =>
      json({ success: false, code: "gateway-not-configured", error: "Płatność przy odbiorze jest niedostępna" }, 400);
    await openCart();
    await React.act(async () => radios()[1].click());
    paymentMethodsResponse = () => json({ success: true, choice: null });
    await clickCheckout();

    assert.equal(JSON.parse(buyBodies[0]).paymentMethod, "cod");
    assert.equal(
      errorText(),
      "Płatność przy odbiorze nie jest dostępna dla tego zamówienia. Wybierz inną formę płatności.",
    );
    assert.equal(paymentMethodsBodies.length, 2, "asked again after the refusal");
    assert.equal(fieldset(), null, "cash on delivery is gone with the new answer");
    assert.equal(JSON.parse(page.win.localStorage.getItem("checkout")!).products.length, 1, "the cart stays");
  });

  it("keeps the regular text for gateway-not-configured when cod was not picked", async () => {
    paymentMethodsResponse = choiceOf(["online", "cod"], []);
    buyAnswer = () => json({ success: false, code: "gateway-not-configured", error: "x" }, 400);
    await openCart();
    await clickCheckout();
    assert.equal(JSON.parse(buyBodies[0]).paymentMethod, "online");
    assert.equal(
      errorText(),
      "Płatności w tym sklepie nie są poprawnie skonfigurowane. Spróbuj ponownie później lub skontaktuj się ze sprzedawcą.",
    );
  });

  it("clears the cart and remembers no pending order for the manual payment page", async () => {
    paymentMethodsResponse = choiceOf(["online", "manual"], ["bankTransfer"]);
    buyUrl = "https://bitsnap.pl/payment/manualPayment/hashedP/ord_1";
    await openCart();
    await React.act(async () => radios()[1].click());
    await clickCheckout();
    assert.equal(JSON.parse(buyBodies[0]).paymentMethod, "manual");
    assert.deepEqual(JSON.parse(page.win.localStorage.getItem("checkout")!).products, []);
    assert.deepEqual(JSON.parse(page.win.localStorage.getItem("bitsnap-purchase")!).flatMap(({ orders }: { orders: unknown[] }) => orders), []);
  });
});

describe("payment logos in the method cards", () => {
  const logo = (id: string, chip?: boolean) => ({
    id,
    src: `https://bitsnap.pl/logos/${id}.v1.svg`,
    alt: id.toUpperCase(),
    width: id === "wide" ? 60 : 32,
    height: 20,
    ...(chip == null ? {} : { chip }),
  });
  const withLogos = (logos: unknown, methods = ["online", "manual", "cod"]) => () =>
    json({ success: true, choice: { methods, manualAccountTypes: ["blik"], logos } });
  const card = (method: string) => doc().querySelector(`[data-payment-method="${method}"]`)!;
  const logoIds = (method: string) =>
    [...card(method).querySelectorAll('[data-bitsnap-checkout-slot="paymentMethodLogo"]')].map((el) =>
      el.getAttribute("data-payment-logo"),
    );
  /** The text a screen reader gets from a card: everything outside aria-hidden subtrees. */
  const spokenText = (node: Node): string => {
    if (node.nodeType === 3) return node.textContent ?? "";
    const el = node as Element;
    if (el.getAttribute?.("aria-hidden") === "true") return "";
    if (el.tagName === "IMG") return el.getAttribute("alt") ?? "";
    return [...node.childNodes].map(spokenText).join("");
  };

  it("shows each card's logos under its description, in the server's order, with fixed slots", async () => {
    paymentMethodsResponse = withLogos({
      online: [logo("blik"), logo("visa", true), logo("wide")],
      cod: [logo("cash")],
    });
    await openCart();
    assert.deepEqual(logoIds("online"), ["blik", "visa", "wide"]);
    assert.deepEqual(logoIds("manual"), [], "no logos for manual");
    assert.equal(card("manual").querySelector('[data-bitsnap-checkout-slot="paymentMethodLogos"]'), null, "no empty row");
    assert.deepEqual(logoIds("cod"), ["cash"]);

    const row = card("online").querySelector('[data-bitsnap-checkout-slot="paymentMethodLogos"]')!;
    assert.equal(row.className, "bsc-method-logos");
    assert.equal(row.previousElementSibling?.className, "bsc-method-desc", "under the description");
    const img = card("online").querySelector<HTMLImageElement>('[data-payment-logo="wide"] img')!;
    assert.equal(img.getAttribute("src"), "https://bitsnap.pl/logos/wide.v1.svg");
    assert.equal(img.getAttribute("width"), "60");
    assert.equal(img.getAttribute("height"), "20");
    assert.equal(img.getAttribute("decoding"), "async");
    assert.equal(img.getAttribute("referrerpolicy"), "no-referrer", "no page URL to the logo host");
    assert.equal(img.className, "bsc-method-logo-img");
  });

  it("shows no logos for an old server and none when there is no choice", async () => {
    paymentMethodsResponse = choiceOf(["online", "manual"], ["blik"]);
    await openCart();
    assert.ok(fieldset());
    assert.equal(doc().querySelector('[data-bitsnap-checkout-slot="paymentMethodLogos"]'), null);
    await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
    doc().body.innerHTML = "";

    paymentMethodsResponse = () => json({ success: true, choice: null, logos: { online: [logo("blik")] } });
    await openCart();
    assert.equal(fieldset(), null);
    assert.equal(doc().querySelector("img"), null, "nothing anywhere in the cart");
  });

  it("removes a logo that fails to load and keeps the others", async () => {
    paymentMethodsResponse = withLogos({ online: [logo("blik"), logo("visa")], manual: [logo("transfer")] });
    await openCart();
    const blocked = card("online").querySelector('[data-payment-logo="blik"] img')!;
    await React.act(async () => void blocked.dispatchEvent(new page.win.Event("error")));
    assert.deepEqual(logoIds("online"), ["visa"]);
    assert.deepEqual(logoIds("manual"), ["transfer"]);

    const last = card("manual").querySelector('[data-payment-logo="transfer"] img')!;
    await React.act(async () => void last.dispatchEvent(new page.win.Event("error")));
    const row = card("manual").querySelector('[data-bitsnap-checkout-slot="paymentMethodLogos"]');
    assert.equal(row?.childElementCount ?? 0, 0, "the emptied row has nothing (cart.css hides it with :empty)");
  });

  it("puts a chip logo on its tile class, in the dark and the light theme", async () => {
    paymentMethodsResponse = withLogos({ online: [logo("blik"), logo("visa", true)] });
    await openCart();
    const root = doc().querySelector('[data-bitsnap-checkout="root"]')!;
    assert.equal(root.getAttribute("data-bitsnap-checkout-theme"), "dark", "the default theme is dark");
    assert.equal(root.classList.contains("dark"), false, "no bare theme class a host `.dark` rule could match");
    assert.equal(card("online").querySelector('[data-payment-logo="visa"]')!.className, "bsc-method-logo bsc-method-logo-chip");
    assert.equal(card("online").querySelector('[data-payment-logo="blik"]')!.className, "bsc-method-logo");
    await React.act(async () => roots.splice(0).forEach((r) => r.unmount()));
    doc().body.innerHTML = "";

    await openCart({ appearance: { theme: "light" } });
    assert.equal(doc().querySelector('[data-bitsnap-checkout="root"]')!.getAttribute("data-bitsnap-checkout-theme"), "light");
    assert.ok(card("online").querySelector('[data-payment-logo="visa"]')!.classList.contains("bsc-method-logo-chip"));
  });

  it("styles the logo slots through appearance.elements and the paymentLogoHeight token", async () => {
    paymentMethodsResponse = withLogos({ online: [logo("blik")] });
    await openCart({
      appearance: {
        tokens: { paymentLogoHeight: "24px" },
        elements: {
          paymentMethodLogos: { className: "my-row", style: { gap: "2px" } },
          paymentMethodLogo: { className: "my-logo", style: { opacity: 0.8 } },
        },
      },
    });
    const row = card("online").querySelector<HTMLElement>('[data-bitsnap-checkout-slot="paymentMethodLogos"]')!;
    const item = row.querySelector<HTMLElement>('[data-bitsnap-checkout-slot="paymentMethodLogo"]')!;
    assert.equal(row.className, "bsc-method-logos my-row");
    assert.equal(row.style.gap, "2px");
    assert.equal(item.className, "bsc-method-logo my-logo");
    assert.equal(item.style.opacity, "0.8");
    const root = doc().querySelector<HTMLElement>('[data-bitsnap-checkout="root"]')!;
    assert.equal(root.style.getPropertyValue("--bitsnap-checkout-payment-logo-height"), "24px");
  });

  it("hides the logos from assistive technology and leaves the cards' names unchanged", async () => {
    paymentMethodsResponse = withLogos({}, ["online", "manual", "cod"]);
    await openCart();
    const before = ["online", "manual", "cod"].map((method) => spokenText(card(method)));
    await React.act(async () => roots.splice(0).forEach((r) => r.unmount()));
    doc().body.innerHTML = "";

    paymentMethodsResponse = withLogos({
      online: [logo("blik"), logo("visa", true)],
      manual: [logo("transfer")],
      cod: [logo("cash")],
    });
    await openCart();
    assert.deepEqual(["online", "manual", "cod"].map((method) => spokenText(card(method))), before);
    for (const img of doc().querySelectorAll<HTMLImageElement>('[data-bitsnap-checkout-slot="paymentMethodLogo"] img')) {
      assert.equal(img.getAttribute("alt"), "");
      assert.equal(img.getAttribute("aria-hidden"), "true");
    }
    for (const row of doc().querySelectorAll('[data-bitsnap-checkout-slot="paymentMethodLogos"]')) {
      assert.equal(row.getAttribute("aria-hidden"), "true");
    }
    const describedBy = doc().getElementById(radios()[0].getAttribute("aria-describedby")!)!;
    assert.equal(describedBy.querySelector("img"), null, "the description holds no logo");
  });
});

process.on("exit", teardownReactPage);
