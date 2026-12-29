import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCartCoupon } from "./cart-coupon";
import { parseCartDeliveryAnswer } from "./cart-delivery";
import { parseCartDiscountContext } from "./cart-discounts";
import { addDelivery, cartMoneySentence, expressButtons, priceProducts, type CartAnswer, type CartOnScreen } from "./cart-money";
import cells from "./fixtures/coupon-cells.json";
import { formatCurrency } from "./lib/round.number";
import { getCheckoutText, type CheckoutTextKey } from "./texts";

/*
 * What the footer makes of real answers of the server, against what the order page then charges: each kind of buyer,
 * each state of the code, each thing that can happen to the delivery. The file is written by
 * `server/public-api/__tests__/coupon-cells.pg.test.ts` of the Bitsnap repository, which also pays each order.
 * `COUPON_CELLS_TABLE=1` prints the table.
 */

type Cell = {
  buyer: string;
  code: string;
  delivery: { amount: number };
  price?: { totalMinor: number; withoutCode: { totalMinor: number } };
  itemsMinor: number;
  check?: unknown;
  context: unknown;
  page: { totalMinor: number; deliveryMinor: number; dearerMinor: number };
  walletMinor: number;
};

const NOW = 1_800_000_000_000;
const money = (minor: number) => formatCurrency(minor, "PLN", "pl-PL").replace(/\u00a0/g, " ");
const text = (key: CheckoutTextKey) => getCheckoutText(key, "pl-PL");

function footer(cell: Cell) {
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
    answer(parseCartDeliveryAnswer(cell)),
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
    dearer: priced.dearer,
    shown: clean(shown),
    spoken: clean(spoken),
    wallets: expressButtons(cart, priced, discounts),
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
});
