import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCartCoupon } from "./cart-coupon";
import { parseCartDelivery } from "./cart-delivery";
import { hasOwnDiscount, parseCartDiscountContext } from "./cart-discounts";
import { addDelivery, cartMoneySentence, priceProducts, type CartAnswer, type CartOnScreen } from "./cart-money";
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
  const cart: CartOnScreen = {
    signature: "cart",
    code: isRemoved ? undefined : "lato",
    removed: isRemoved ? "lato" : undefined,
    totalMinor: cell.itemsMinor,
    isComplete: true,
    isSettled: true,
    currency: "PLN",
    isSignedIn: cell.buyer !== "guest",
    now: NOW,
  };
  const context = parseCartDiscountContext(cell.context);
  const priced = addDelivery(
    priceProducts(cart, { coupon: isRemoved ? none : answer(parseCartCoupon(cell.check)), discounts: answer(context) }),
    cart,
    answer(parseCartDelivery({ delivery: cell.delivery })),
  );
  const { shown } = cartMoneySentence(priced, {
    currency: "PLN",
    locale: "pl-PL",
    text,
    format: (minor) => money(minor),
    lines: [{ productID: "prodv2_x_default", name: "Kubek" }],
  });
  return {
    status: priced.coupon?.status ?? "removed",
    products: priced.productsMinor,
    whole: priced.whole?.minor,
    isDeliveryLowered: priced.isDeliveryLowered === true,
    dearer: priced.extraMinor ?? 0,
    shown: shown.replace(/\u00a0/g, " "),
    hasWallets: !hasOwnDiscount(context),
  };
}

describe("the footer and the order page name one amount", () => {
  const all = Object.entries(cells as unknown as Record<string, Cell>);

  it("has every kind of buyer, state of the code and end of the delivery", () => {
    assert.equal(all.length, 52);
  });

  for (const [name, cell] of all) {
    it(name, () => {
      const said = footer(cell);
      if (said.whole == null) {
        // The code takes a part off the delivery: no total, and the note says where the buyer will see it.
        assert.deepEqual([said.isDeliveryLowered, cell.page.deliveryMinor], [true, 1500]);
        assert.ok(said.products != null && said.products < cell.itemsMinor);
      } else {
        assert.equal(said.whole, cell.page.totalMinor);
        assert.equal(said.dearer, cell.page.dearerMinor);
      }
      // A wallet charges its own amount: it stays only where that is the one of the order page.
      if (said.hasWallets) assert.equal(cell.walletMinor, cell.page.totalMinor);
      else assert.notEqual(cell.walletMinor, cell.page.totalMinor);
      // Without a discount of the code the footer says why; nothing is taken off in silence.
      if (["waiting", "refused", "removed"].includes(cell.code)) assert.notEqual(said.shown, "");
      if (process.env.COUPON_CELLS_TABLE === "1") {
        const drawer = said.whole != null ? `${money(said.whole)} z dostawą` : `${money(said.products!)} za produkty, „${text("deliveryLoweredNext")}”`;
        console.log(
          `| ${name.split(" / ").join(" | ")} | ${drawer} | ${said.shown || "–"} | ${said.hasWallets ? money(cell.walletMinor) : "ukryte"} | ${money(cell.page.totalMinor)}${cell.page.dearerMinor ? `, „Bez kodu zapłacisz o ${money(cell.page.dearerMinor)} mniej.”` : ""} |`,
        );
      }
    });
  }
});
