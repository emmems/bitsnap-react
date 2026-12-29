import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parseCartCoupon } from "./cart-coupon";
import { cartDeliveryNote, parseCartDeliveryAnswer } from "./cart-delivery";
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
  ways: Way[];
  waysWithout: Way[];
  walletMinor: number | null;
  /** What the server says when the buyer has taken the code off. */
  removed?: Pick<Cell, "context" | "delivery"> & Pick<GridCart, "toFree"> & { walletMinor: number | null };
  /** How much more the products have to cost until some courier is free, and until the code works whichever way is chosen. */
  toFree: number | null;
  toCode: number | null;
  /** When so much is added: how much more the buyer pays with the code than without it, with each way to deliver. */
  toCodeExtras: number[] | null;
};

/** What the order page shows with this way to deliver chosen. */
type Way = { name: string | null; isPickup: boolean; isPoint?: true; deliveryMinor: number; hasCode: boolean };

const NOW = 1_800_000_000_000;
const money = (minor: number) => formatCurrency(minor, "PLN", "pl-PL").replace(/\u00a0/g, " ");
const text = (key: CheckoutTextKey) => getCheckoutText(key, "pl-PL");

const AMOUNT = String.raw`(\d[\d ]*,\d\d) zł`;
/** The amount after these words, in minor units. */
const amountAfter = (said: string, words: string) => {
  const found = new RegExp(`${words} ?${AMOUNT}`).exec(said)?.[1];
  return found == null ? undefined : Math.round(Number(found.replace(/ /g, "").replace(",", ".")) * 100);
};

const dearerIn = (said: string) => {
  const extraMinor = amountAfter(said, "Bez kodu zapłacisz o");
  return extraMinor == null ? undefined : { extraMinor, withoutMinor: amountAfter(said, "mniej:(?: od)?")! };
};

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
  const note = cartDeliveryNote(priced.delivery, { locale: "pl-PL", currency: "PLN", text, money });
  return {
    note:
      priced.unavailable === "nobody"
        ? text("deliveryNobody")
        : note == null
          ? text("shippingTaxesNext")
          : clean([note.pickup, note.cost, note.missing].filter(Boolean).join(". ")),
    status: priced.coupon?.status ?? cell.code,
    products: priced.productsMinor,
    whole: priced.whole?.minor,
    isFrom: priced.whole?.isFrom,
    isDeliveryFree: priced.delivery?.free === true,
    isPriceKnown: priced.isPriceKnown,
    /** "Bez kodu zapłacisz o 4,50 zł mniej: 105,00 zł." */
    dearer: dearerIn(clean(shown)),
    shown: clean(shown),
    spoken: clean(spoken),
    wallets: expressButtons(cart, priced, discounts),
    /** Said next to the buttons of a code for this buyer alone: what they charge without it. */
    walletsSaid: priced.isOnlyForBuyer ? (priced.wallets ?? "without the code") : undefined,
  };
}

it("reads what the server says about the missing amount", () => {
  const cell = Object.values(carts as unknown as Record<string, { price?: { dearerThen?: object } }>).find(({ price }) => price?.dearerThen != null)!;
  const read = (dearerThen: unknown) => parseCartDeliveryAnswer({ ...cell, price: { ...cell.price, dearerThen } })?.price?.dearerThen;
  assert.deepEqual([read({ extraMinor: 430 }), read({}), read({ extraMinor: "430" }), read(undefined)], [{ extraMinor: 430 }, {}, {}, undefined]);
});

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

  /** The total with the first way to deliver a wallet offers: it has no map for the points of some networks. */
  const ofWallets = (ways: Way[], totals: number[]) => totals[Math.max(0, ways.findIndex(({ isPoint }) => !isPoint))];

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
      else if (said.walletsSaid == null) check("the wallets", cart.walletMinor, ofWallets(cart.ways, totals));
      else if (said.walletsSaid === "without the code") check("the wallets without the code, no amount named", cart.walletMinor, ofWallets(cart.waysWithout, without));
      else {
        const { minor, withCodeMinor, isFrom, isWithCodeFrom } = said.walletsSaid;
        check(isFrom ? "the wallets without the code (from)" : "the wallets without the code", minor, isFrom ? Math.min(...without) : cart.walletMinor);
        check("the checkout with the code", withCodeMinor, isWithCodeFrom ? Math.min(...totals) : page.totalMinor);
      }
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
    if (said.wallets === "open") check("the wallets", removed.walletMinor, ofWallets(cart.waysWithout, without));
    return wrong;
  }

  const pricesOf = (ways: Way[]) => ways.map(({ deliveryMinor }) => deliveryMinor);
  const isOne = (prices: number[]) => new Set(prices).size === 1;

  /** What the note says of the delivery, against what the order page asks for with every way to deliver. */
  function untrueNote(
    { note, whole, shown }: ReturnType<typeof footer>,
    { ways, totals, toFree, isPayable, isWithCode }: { ways: Way[]; totals: number[]; toFree: number | null; isPayable: boolean; isWithCode: boolean },
  ): string[] {
    const wrong: string[] = [];
    if (!isPayable) return /nie dostarcza/.test(note) ? [] : [`nobody delivers it, and the note says: ${note}`];
    const couriers = pricesOf(ways.filter((way) => !way.isPickup));
    const pickups = pricesOf(ways.filter((way) => way.isPickup));
    const isOnlyPickup = note.includes("Tylko odbiór osobisty");
    if (note.includes("nie dostarcza")) return ["the note says that nobody delivers it"];
    const named: number[] = [];
    const from = amountAfter(note, "(?:Dostawa|Tylko odbiór osobisty,) od");
    const exact = amountAfter(note, "(?:Dostawa|Tylko odbiór osobisty,)");
    const isFree = /Darmowa dostawa|bez opłat/.test(note);
    const about = isOnlyPickup ? pickups : couriers;
    const isAboutAll = about.length > 0 && isOnlyPickup === (couriers.length === 0);
    const kind = (what: string) => wrong.push(`${what}: "${note}", and the page asks ${pricesOf(ways).join(", ")}`);
    if (from ?? exact ?? isFree) if (!isAboutAll) kind("the note is about another way");
    if (isFree) {
      named.push(0);
      // A cart without a code has no total next to it, and says "free" as soon as one of the ways is.
      if (isWithCode ? about.some((price) => price > 0) : !about.includes(0)) kind("not every delivery is free");
    }
    if (from != null) {
      named.push(from);
      // Without a code "from" also means that another parcel would cost more, and no total stands next to it.
      if (from !== Math.min(...about) || (whole != null && isOne(about))) kind("'od' is not the lowest of several");
    }
    if (exact != null) {
      named.push(exact);
      if (about.some((price) => price !== exact)) kind("not every delivery costs that");
    }
    const pickup = amountAfter(note, "Odbiór osobisty");
    if (pickup != null) {
      named.push(pickup);
      if (pickup !== Math.min(...pickups)) kind("the pickup costs something else");
    }
    for (const [, price] of shown.matchAll(/„[^”]+, ([\d\s]+,\d\d) zł”/g)) named.push(Number(price!.replace(/\D/g, "")));
    if (whole != null && named.length > 0 && !ways.some((way, i) => totals[i] === whole && named.includes(way.deliveryMinor)))
      kind(`nothing explains the total ${whole}`);
    const missing = amountAfter(note, "Do darmowej dostawy brakuje");
    if (missing != null && missing !== toFree) wrong.push(`${missing} more is said to make the delivery free, not ${toFree}`);
    return wrong;
  }

  /** What the sentence of the code says, against what the code does with every way to deliver. */
  function untrueSentence(said: ReturnType<typeof footer>, cart: GridCart): string[] {
    const wrong: string[] = [];
    const { ways, totals, without, toCode, itemsMinor } = cart;
    const words = `${said.shown} ${said.spoken}`;
    const working = ways.filter(({ hasCode }) => hasCode);
    const idle = ways.filter(({ hasCode }) => !hasCode);
    const isMixed = working.length > 0 && idle.length > 0;
    const extras = totals.map((total, i) => total - without[i]!);
    const dearer = ways.filter((_, i) => extras[i]! > 0);
    const kind = (what: string) =>
      wrong.push(`${what}: "${said.shown || said.spoken}", and the page: ${ways.map((way, i) => `${way.name} ${totals[i]}${way.hasCode ? " with the code" : ""}, ${without[i]} without`).join("; ")}`);
    const isSame = (one: Way, other: Way) => one.name === other.name && one.deliveryMinor === other.deliveryMinor;
    /** The ways a list of names is about: exactly `some`. A name that fits another one too sends the buyer to the wrong one. */
    const isAbout = (list: string, some: Way[]): boolean => {
      if (list.includes("niektóre sposoby dostawy"))
        return some.some((way) => ways.some((other) => !some.includes(other) && isSame(way, other)));
      const more = /i jeszcze (\d+)/.exec(list)?.[1];
      const named = [...list.matchAll(/„([^”]+?)(?:, ([\d\s]+,\d\d) zł)?”/g)].map(([, name, price]) =>
        ways.filter((way) => way.name === name && (price == null || way.deliveryMinor === Number(price.replace(/\D/g, "")))),
      );
      const all = new Set(named.flat());
      const labels = some.filter((way, i) => !some.slice(0, i).some((other) => isSame(way, other))).length;
      return named.every((one) => one.length > 0) && [...all].every((way) => some.includes(way)) &&
        (more == null ? all.size === some.length : named.length + Number(more) === labels);
    };
    const listed = (after: RegExp) => after.exec(words)?.[1];

    const onlyWith = listed(/działa tylko, gdy wybierzesz ([^.]+)\./);
    const notWith = listed(/nie działa, gdy wybierzesz ([^.]+)\./);
    if (onlyWith != null && !isAbout(onlyWith, working)) kind("the code works with others");
    if (notWith != null && !isAbout(notWith, idle)) kind("the code does nothing with others");
    if (isMixed && onlyWith == null && notWith == null && !/gdy wybierzesz płatną dostawę/.test(words))
      kind("the code works with some only, and nothing says so");
    if (/gdy wybierzesz płatną dostawę/.test(words)) {
      if (working.length === 0 || ways.some((way) => way.hasCode !== way.deliveryMinor > 0)) kind("the code does not work with every paid delivery");
    }
    const missing = amountAfter(words, "Do rabatu brakuje");
    if (missing != null) {
      const isBefore = words.includes("To kwota przed dostawą");
      if (working.length > 0) kind("something is missing to a discount the buyer can have");
      else if (toCode == null || (isBefore ? missing < toCode : missing !== toCode)) kind(`${missing} is not what is missing, ${toCode} is`);
      if (isBefore && !ways.some((way) => way.deliveryMinor > 0)) kind("no delivery costs anything");
    }
    if (/Z dostawą to już wystarczy/.test(words) && idle.length > 0) kind("it is not enough");
    if (/zwykłej cenie|Nie możemy teraz użyć|nie łączy się/.test(words) && working.length > 0) kind("the code works");

    const by = amountAfter(words, "(?:o|zapłacisz wtedy o)");
    const isPlain = /Bez kodu zapłacisz o/.test(words);
    const isThen = /Bez kodu zapłacisz wtedy|Bez kodu możesz wtedy zapłacić/.test(words);
    /** About the cart with the missing amount added. */
    const then = missing != null ? (cart.toCodeExtras ?? []) : undefined;
    const isPerhaps = /Bez kodu możesz zapłacić mniej/.test(words);
    const dearerWith = listed(/Gdy wybierzesz (.+?), bez kodu/);
    if (then != null) {
      const isDearerThen = then.some((extra) => extra > 0);
      if (isDearerThen !== isThen) kind(`with ${missing} more the code makes it ${isDearerThen ? "" : "not "}dearer (${then.join(", ")})`);
      if (isThen && by != null && then.some((extra) => extra !== by)) kind("then not with every delivery so much less");
    }
    if (dearer.length > 0 && !isPlain && !isThen && !isPerhaps && dearerWith == null) kind("the code makes it dearer, and nothing says so");
    if (dearer.length === 0 && (isPlain || (isThen && then == null) || isPerhaps || dearerWith != null)) kind("the code makes nothing dearer");
    const isEvery = (some: Way[]) => ways.every((way, i) => !some.includes(way) || extras[i] === by);
    if (isPlain && !isEvery(ways)) kind("not with every delivery so much less");
    if (isThen && then == null && by != null && !isEvery(working)) kind("not with every such delivery so much less");
    if (dearerWith != null && (!isAbout(dearerWith, dearer) || (by != null && !isEvery(dearer)))) kind("others are dearer, or by another amount");
    const other = amountAfter(words, "możesz zapłacić mniej:(?: od)?");
    if (other != null && !(other < (said.whole ?? said.products!))) kind("the total without the code is not lower");
    const saved = amountAfter(words, "(?:oszczędzasz|obniża cenę o)");
    if (saved != null) {
      if (dearer.length === ways.length && working.length > 0) kind("nothing is saved");
      if (!ways.some((way, i) => itemsMinor + way.deliveryMinor - saved === totals[i])) kind(`${saved} is not what comes off`);
    }
    return wrong;
  }

  /** Nobody delivers this cart: what the sentence of the code may not promise, ask for or count. */
  function untrueUnsent({ shown, spoken }: ReturnType<typeof footer>): string[] {
    const words = `${shown} ${spoken}`;
    const wrong: string[] = [];
    const kind = (what: string) => wrong.push(`nobody delivers it, and the code sentence ${what}: "${words.trim()}"`);
    if (/koszt też się liczy|licząc z dostawą|dostaw/.test(words.replace(/Nie dostarcza[^.]*\./, ""))) kind("counts a delivery");
    if (/brakuje/.test(words)) kind("asks to add goods");
    if (/gdy wybierzesz/i.test(words)) kind("names a delivery");
    if (/Bez kodu/.test(words)) kind("compares prices");
    if (/Kupisz w zwykłej cenie/.test(words)) kind("says that it can be bought");
    return wrong;
  }

  /** Every word about the delivery, the minimum and the saving. */
  function untrue(cart: GridCart): string[] {
    const { ways, totals, without, toFree, page, isShipped, removed } = cart;
    const { isPayable } = page;
    const said = footer(cart, isShipped);
    const isKnown = said.isPriceKnown && said.status !== "unchecked";
    const wrong: string[] = [];
    if (isShipped && (isKnown || !isPayable)) wrong.push(...untrueNote(said, { ways, totals, toFree, isPayable, isWithCode: cart.code !== "none" }));
    if (cart.code !== "none" && isPayable && isKnown) wrong.push(...untrueSentence(said, cart));
    if (cart.code !== "none" && !isPayable) wrong.push(...untrueUnsent(said));
    if (removed != null && isShipped) {
      const after = footer({ ...cart, ...removed, code: "removed", check: undefined, price: undefined });
      if (!isPayable) wrong.push(...untrueUnsent(after).map((what) => `code taken off, ${what}`));
      if (after.whole != null || !isPayable)
        wrong.push(
          ...untrueNote(after, { ways: cart.waysWithout, totals: without, toFree: removed.toFree, isPayable, isWithCode: true }).map((what) => `code taken off, ${what}`),
        );
    }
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
    const words = all.flatMap(([name, cart]) => untrue(cart).map((kind) => `${name} => ${kind}`));
    if (folder) {
      const kinds = Map.groupBy(words, (line) => line.split(" => ")[1]!.split(": ")[0]!.replace(/\d+/g, "N"));
      console.log(`${words.length} untrue words in ${new Set(words.map((line) => line.split(" => ")[0])).size} carts`);
      for (const [kind, lines] of [...kinds].sort((a, b) => b[1].length - a[1].length)) console.log(`${lines.length} × ${kind}, first: ${lines[0]}`);
    }
    assert.ok(all.length > 30);
    assert.deepEqual(wrong.slice(0, 40), []);
    assert.deepEqual(words.slice(0, 40), []);
  });
});
