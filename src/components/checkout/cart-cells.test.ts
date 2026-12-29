import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parseCartCoupon } from "./cart-coupon";
import { parseCartDeliveryAnswer } from "./cart-delivery";
import { parseCartDiscountContext } from "./cart-discounts";
import { addDelivery, cartMoneySentence, expressButtons, priceProducts, type CartAnswer, type CartOnScreen } from "./cart-money";
import carts from "./fixtures/coupon-carts.json";
import cells from "./fixtures/coupon-cells.json";
import minimums from "./fixtures/coupon-minimum.json";
import { formatCurrency } from "./lib/round.number";
import { getCheckoutText, type CheckoutTextKey } from "./texts";

/*
 * What the footer makes of real answers of the server, against what the order page then charges: each kind of buyer,
 * each state of the code, each thing that can happen to the delivery. The file is written by
 * `server/public-api/__tests__/coupon-cells.pg.test.ts` of the Bitsnap repository, which also pays each order;
 * `coupon-minimum.json` by `coupon-minimum.pg.test.ts` next to it: codes with a minimum; `coupon-carts.json` by
 * `coupon-carts.pg.test.ts`, which also writes thousands of carts for `COUPON_CARTS=<folder>`.
 * `COUPON_CELLS_TABLE=1` prints the table.
 */

type Cell = {
  buyer: string;
  code: string;
  delivery: { amount: number } | null;
  price?: { totalMinor: number; withoutCode: { totalMinor: number } };
  itemsMinor: number;
  check?: unknown;
  context: unknown;
  page: { totalMinor: number; deliveryMinor: number; dearerMinor: number };
  walletMinor: number;
};

/** A cart of the grid: what the order page shows for each way to deliver, the first one first, and what it refuses. */
type GridCart = Omit<Cell, "walletMinor" | "page"> & {
  lines: number;
  isShipped: boolean;
  page: Cell["page"] & { isPayable: boolean };
  totals: number[];
  without: number[];
  walletMinor: number | null;
  /** What the server says when the buyer has taken the code off. */
  removed?: Pick<Cell, "context" | "delivery"> & { walletMinor: number | null };
};

const NOW = 1_800_000_000_000;
const money = (minor: number) => formatCurrency(minor, "PLN", "pl-PL").replace(/\u00a0/g, " ");
const text = (key: CheckoutTextKey) => getCheckoutText(key, "pl-PL");

function footer(cell: Omit<Cell, "page" | "walletMinor">, isShipped = true) {
  const answer = <T>(value: T | null | undefined): CartAnswer<T> => ({ askedFor: "cart", value: value ?? null, isAsking: false, at: NOW });
  const none = { askedFor: undefined, value: undefined, isAsking: false };
  const isRemoved = cell.code === "removed";
  const code = isRemoved || cell.code === "none" ? undefined : "lato";
  const cart: CartOnScreen = {
    signature: "cart",
    code,
    removed: isRemoved ? "lato" : undefined,
    totalMinor: cell.itemsMinor,
    isComplete: true,
    isSettled: true,
    currency: "PLN",
    isSignedIn: cell.buyer !== "guest",
    now: NOW,
  };
  const discounts = answer(cell.context === null ? null : parseCartDiscountContext(cell.context));
  const priced = addDelivery(
    priceProducts(cart, { coupon: isRemoved || code == null ? none : answer(parseCartCoupon(cell.check)), discounts }),
    cart,
    isShipped ? answer(parseCartDeliveryAnswer(cell)) : none,
  );
  const { shown, spoken } = cartMoneySentence(priced, {
    currency: "PLN",
    locale: "pl-PL",
    text,
    format: (minor) => money(minor),
    lines: [{ productID: "prodv2_x_default", name: "Kubek" }],
  });
  const clean = (value: string) => value.replace(/\u00a0/g, " ");
  return {
    status: priced.coupon?.status ?? cell.code,
    products: priced.productsMinor,
    whole: priced.whole?.minor,
    isFrom: priced.whole?.isFrom,
    isDeliveryFree: priced.delivery?.free === true,
    isPriceKnown: priced.isPriceKnown,
    dearer: priced.dearer,
    shown: clean(shown),
    spoken: clean(spoken),
    wallets: expressButtons(cart, priced, discounts),
    /** Said next to the buttons of a code for this buyer alone: what they charge without it. */
    walletsSaid: priced.isOnlyForBuyer ? priced.wallets : undefined,
  };
}

describe("the footer, the express buttons and the order page name one amount", () => {
  const all = Object.entries(cells as unknown as Record<string, Cell>);
  const print = (name: string, drawer: string, said: ReturnType<typeof footer>, wallet: string, page: string) => {
    if (process.env.COUPON_CELLS_TABLE !== "1") return;
    console.log(`| ${name.split(" / ").join(" | ")} | ${drawer} | ${said.shown || "–"} | ${wallet} | ${page} |`);
  };

  it("has every kind of buyer, state of the code and end of the delivery", () => {
    assert.equal(all.length, 52);
  });

  for (const [name, cell] of all) {
    it(name, () => {
      const said = footer(cell);
      const { page } = cell;
      assert.equal(said.whole, page.totalMinor);
      assert.equal(said.dearer?.extraMinor ?? 0, page.dearerMinor);
      if (said.dearer != null) {
        // Both totals on screen and read out, and nothing about a saving.
        assert.equal(said.dearer.withoutMinor, page.totalMinor - page.dearerMinor);
        for (const amount of [said.dearer.withoutMinor, page.totalMinor]) {
          assert.ok(`${said.shown} ${said.spoken}`.includes(money(amount)), said.spoken);
        }
        assert.doesNotMatch(`${said.shown} ${said.spoken}`, /oszczędzasz|obniża/);
      }
      // A wallet charges its own amount: it stays only where that is the one of the order page.
      assert.equal(said.wallets, cell.walletMinor === page.totalMinor ? "open" : "held");
      // Without a discount of the code the footer says why; nothing is taken off in silence.
      if (["waiting", "refused", "removed"].includes(cell.code)) assert.notEqual(said.shown, "");
      print(
        name,
        `${money(said.whole!)} z dostawą`,
        said,
        said.wallets === "open" ? money(cell.walletMinor) : "ukryte",
        `${money(page.totalMinor)}${page.dearerMinor ? `, „Bez kodu zapłacisz o ${money(page.dearerMinor)} mniej.”` : ""}`,
      );
    });
  }

  const withMinimum = Object.entries(minimums as unknown as Record<string, Cell>);

  it("has every minimum, free delivery, cover of the code and kind of buyer, and a cart with nothing to send", () => {
    assert.equal(withMinimum.length, 35);
  });

  for (const [name, cell] of withMinimum) {
    it(name, () => {
      const said = footer(cell);
      const { page } = cell;
      // Nothing is sent: the products are the whole price.
      assert.equal(cell.delivery == null ? said.products : said.whole, page.totalMinor);
      assert.equal(said.dearer?.extraMinor ?? 0, page.dearerMinor);
      if (said.dearer != null) assert.match(said.shown, /^Bez kodu zapłacisz o .+ mniej: .+\.$/);
      // A wallet charges its own amount: it stays only where that is the one of the order page. It does not know the
      // buyer, so it can be hidden from one with a discount of their own also where the amounts happen to agree.
      if (said.wallets === "open") assert.equal(cell.walletMinor, page.totalMinor);
      else assert.match(name, /own discount/);
      print(
        name,
        `${money(said.whole ?? said.products!)}${cell.delivery == null ? "" : " z dostawą"}`,
        said,
        said.wallets === "open" ? money(cell.walletMinor) : "ukryte",
        money(page.totalMinor),
      );
    });
  }

  it("the server does not know the delivery: no total and no wallet while the code can still work", () => {
    const cell = (name: string) => withMinimum.find(([key]) => key === name)![1];
    const waiting = cell("minimum with the delivery / free over 100 / code on products / guest");
    for (const unknown of [waiting, { ...waiting, code: "applied", check: all[0][1].check }]) {
      const said = footer({ ...unknown, delivery: null, price: undefined });
      assert.deepEqual([said.whole, said.wallets], [undefined, "held"]);
    }
    // Nothing is sent: the server is not asked, and there is nothing to wait for.
    const eBooks = footer({ ...cell("e-books / code waits"), price: undefined }, false);
    assert.deepEqual([eBooks.products, eBooks.wallets], [10_500, "open"]);
  });

  it("the discount answer failed: a signed-in buyer gets the usual price and the checkout, and no express button", () => {
    const club = all.find(([name]) => name === "club / applied / free kept")![1];
    const failed: Cell = { ...club, context: null };
    const said = footer(failed);
    assert.deepEqual([said.status, said.products, said.whole, said.wallets], ["unchecked", 13_000, undefined, "held"]);
    const without = footer({ ...failed, code: "none", price: undefined });
    assert.deepEqual([without.products, without.whole, without.shown, without.wallets], [13_000, undefined, "", "held"]);
    // A guest has no discount of their own to miss.
    assert.equal(footer({ ...failed, buyer: "guest", context: {} }).wallets, "open");
    print("signed in, club / applied, none / discount answer failed", `${money(13_000)} za produkty`, said, "ukryte", money(club.page.totalMinor));
  });

  /** What the drawer says of one cart, against the order page with every way to deliver. */
  function disagreements(cart: GridCart): string[] {
    const wrong: string[] = [];
    const check = (kind: string, said: unknown, truth: unknown) => {
      if (said !== truth) wrong.push(`${kind}: ${said}, not ${truth}`);
    };
    const said = footer(cart, cart.isShipped);
    const { page, totals, without } = cart;
    const isWithCode = cart.code !== "none";
    // Without a code the drawer names no total with the delivery, and the wallets are as they were before codes.
    if (!isWithCode) return wrong;
    if (!cart.isShipped) check("the products", said.products, page.totalMinor);
    else if (said.whole != null) {
      check(said.isFrom ? "the total (from)" : "the total", said.whole, said.isFrom ? Math.min(...totals) : page.totalMinor);
      // "From" is said only when the buyer has a choice, and "free" only when the page starts with it.
      if (said.isFrom) check("'from' without a choice", new Set(totals).size > 1, true);
      else check("no 'from', and another way costs more", totals.some((total) => total > totals[0]), false);
      if (said.isDeliveryFree) check("the free delivery", page.deliveryMinor, 0);
    } else if (said.isPriceKnown && page.isPayable) wrong.push("no total, and the drawer takes it for known");
    if (said.wallets === "open") {
      if (!page.isPayable) wrong.push("a wallet for goods nobody can deliver");
      else if (said.walletsSaid == null) check("the wallets", cart.walletMinor, page.totalMinor);
      else {
        const { minor, withCodeMinor, isFrom, isWithCodeFrom } = said.walletsSaid;
        check(isFrom ? "the wallets without the code (from)" : "the wallets without the code", minor, isFrom ? Math.min(...without) : cart.walletMinor);
        check("the checkout with the code", withCodeMinor, isWithCodeFrom ? Math.min(...totals) : page.totalMinor);
      }
    }
    if (page.isPayable && (said.whole != null || !cart.isShipped)) {
      // A total without the code in it (the page starts with a pickup, too cheap for its minimum) is not made dearer by it.
      const isDearer = ["applied", "listed"].includes(said.status) && totals.some((total, i) => total > without[i]);
      check("says that the code makes it dearer", said.dearer != null, isDearer);
      if (said.dearer?.extraMinor != null) check("how much dearer", said.dearer.extraMinor, page.dearerMinor);
      if (said.dearer != null)
        check("the total without the code", said.dearer.withoutMinor, said.dearer.isFrom ? Math.min(...without) : without[0]);
    }
    return wrong;
  }

  /** The code taken off in the drawer: the total is the one the order page starts with without it, or the lowest with "od". */
  function afterRemoval(cart: GridCart): string[] {
    const { removed, without, page, isShipped } = cart;
    if (removed == null || !page.isPayable) return [];
    const wrong: string[] = [];
    const check = (kind: string, said: unknown, truth: unknown) => {
      if (said !== truth) wrong.push(`code taken off, ${kind}: ${said}, not ${truth}`);
    };
    const said = footer({ ...cart, ...removed, code: "removed", check: undefined, price: undefined }, isShipped);
    if (!isShipped) check("the products", said.products, without[0]);
    else if (said.whole != null) {
      check(said.isFrom ? "the total (from)" : "the total", said.whole, said.isFrom ? Math.min(...without) : without[0]);
      if (said.isFrom) check("'from' without a choice", new Set(without).size > 1, true);
      else check("no 'from', and another way costs more", without.some((total) => total > without[0]), false);
      if (said.isDeliveryFree) check("the free delivery", without[0], said.products);
    } else if (removed.delivery != null) wrong.push("code taken off, no total");
    if (said.wallets === "open") check("the wallets", removed.walletMinor, without[0]);
    return wrong;
  }

  const folder = process.env.COUPON_CARTS;
  it("in the carts of the grid", () => {
    const all = folder
      ? readdirSync(folder)
          .filter((name) => /^\d+\.json$/.test(name))
          .flatMap((name) => Object.entries(JSON.parse(readFileSync(join(folder, name), "utf8")) as Record<string, GridCart>))
      : Object.entries(carts as unknown as Record<string, GridCart>);
    const wrong = all.flatMap(([name, cart]) => [...disagreements(cart), ...afterRemoval(cart)].map((kind) => `${name} => ${kind}`));
    const count = (is: (said: ReturnType<typeof footer>) => boolean) =>
      all.filter(([, cart]) => cart.code !== "none" && is(footer(cart, cart.isShipped))).length;
    if (folder) {
      console.log(
        `${all.length} carts; with a code: ${count(({ isFrom }) => isFrom === true)} "from", ${count(({ isPriceKnown }) => !isPriceKnown)} not known, ${count(({ wallets }) => wallets === "open")} with wallets; ${wrong.length} disagreements`,
      );
    }
    assert.ok(all.length > 30);
    assert.deepEqual(wrong.slice(0, 40), []);
  });
});
