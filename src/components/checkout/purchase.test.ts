import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import {
  OneClickAuthorizePaymentRequestSchema,
  OneClickAuthorizePaymentResponse_Outcome as Outcome,
  OneClickAuthorizePaymentResponseSchema,
  type OneClickAuthorizePaymentRequest,
} from "src/gen/proto/public/v1/public_api_pb";
import { type Attempt, type KeptPurchase, type Purchase, type PurchaseNews, type PurchaseView, State } from "./purchase";
import { FakePurchases, proto, readRequest, refusal } from "./purchase-testing";
import type { WalletSession } from "./wallet-session";

/*
 * What two tabs show and allow of one purchase, with the real functions (`createPurchase`, `startWalletSession`, and the
 * cart they change) and a shop that keeps the payments like ours. The clock is a fake one.
 */

const page = setupReactPage();
const KEY = "bitsnap-purchase";
const OLD_KEY = "bitsnap-pending-order";
const DAY_MS = 24 * 60 * 60_000;
const MUG = { id: "line", productID: "mug", quantity: 2 };

let createPurchase: typeof import("./purchase.ts").createPurchase;
let startWalletSession: typeof import("./wallet-session.ts").startWalletSession;
let newID: typeof import("./order-id.ts").newID;
let pendingOrders: typeof import("./pending-order.ts");
let cart: typeof import("./CartProvider.tsx");
const original = { error: console.error, warn: console.warn };

before(async () => {
  ({ createPurchase } = await import("./purchase.ts"));
  ({ startWalletSession } = await import("./wallet-session.ts"));
  ({ newID } = await import("./order-id.ts"));
  pendingOrders = await import("./pending-order.ts");
  cart = await import("./CartProvider.tsx");
  cart.setProjectID(TEST_KEY);
  console.error = console.warn = () => {};
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-29T12:00:00Z") });
});
after(() => {
  mock.timers.reset();
  Object.assign(console, original);
  teardownReactPage();
});

const turn = () => new Promise((resolve) => setImmediate(resolve));
const quiet = async (turns = 6) => {
  for (let at = 0; at < turns; at++) await turn();
};
/** The time passes, and what waits for it goes on in between. */
async function pass(ms: number, step = 1000) {
  for (let left = ms; left > 0; left -= step) {
    mock.timers.tick(Math.min(step, left));
    await quiet(3);
  }
}

/** The shop, and what its gateway does with the next payment. */
class Shop extends FakePurchases {
  next: "accept" | "refuse" | "bank" | "page" | "lostBefore" | "lostAfter" | "late" | "mute" = "accept";
  isDown = false;
  requests: OneClickAuthorizePaymentRequest[] = [];
  /** What a request accepted and its page did not show. */
  unread: string[][] = [];
  /** Payments that began while another one could be paid, with what the request accepted. */
  second: { id: string; live: string[]; accepted: string[] }[] = [];

  ask = async (purchase: KeptPurchase, end?: string): Promise<Attempt[]> => {
    await turn();
    if (this.isDown) throw new Error("down");
    this.looks++;
    if (end != null) this.end(purchase.id, end);
    return this.answer(purchase.id).attempts.map(({ ageSeconds, finishUrl: url, ...one }) => ({
      ...one,
      ...(url != null ? { url } : {}),
      at: Date.now() - Number(ageSeconds) * 1000,
    }));
  };

  /** The payment arrives. */
  private arrive(request: OneClickAuthorizePaymentRequest, how: Shop["next"]): Response {
    const orderId = request.orderId!;
    const live = this.live().map(({ id }) => id);
    const reason = this.takeRequest(request);
    if (reason != null) return refusal("failed_precondition", reason);
    if (live.length > 0) this.second.push({ id: orderId, live, accepted: request.acceptedAttemptIds });
    const attempt = this.attempt(orderId)!;
    if (how === "refuse") {
      attempt.state = State.REFUSED;
      return refusal("invalid_argument", "payment_refused");
    }
    const at = how === "bank" || how === "page" ? how : undefined;
    const redirectUrl = at && `https://pay.example/${orderId}`;
    Object.assign(attempt, { state: State.OPEN, finishUrl: redirectUrl });
    const outcome = at == null ? Outcome.ACCEPTED : at === "bank" ? Outcome.NEXT_STEP : Outcome.OTHER_PAGE;
    return proto(OneClickAuthorizePaymentResponseSchema, { isSuccess: true, orderId, outcome, redirectUrl });
  }

  receive = async (input: string, init?: RequestInit): Promise<Response> => {
    if (!String(input).endsWith("/AuthorizeOneClickPayment")) return new Response(null, { status: 202 });
    const request = await readRequest(OneClickAuthorizePaymentRequestSchema, init);
    this.requests.push(request);
    const how = this.next;
    if (this.isDown || how === "lostBefore") throw new TypeError("Failed to fetch");
    if (how === "late") {
      // On its way for longer than the page waits.
      setTimeout(() => void this.arrive(request, "accept"), 32_000);
      return new Promise(() => {});
    }
    const answer = this.arrive(request, how);
    if (how === "lostAfter") throw new TypeError("Failed to fetch");
    return how === "mute" ? new Promise(() => {}) : answer;
  };
}

/** The browser: one storage for its tabs. `lagMs`: a tab reads what another one wrote only then. */
class Browser {
  tabs = new Set<Tab>();
  data = new Map<string, string>();
  constructor(readonly lagMs: number) {}
}

class Tab {
  purchase: Purchase;
  /** What this tab has read. */
  private seen = new Map<string, string>();
  private isGone = false;
  isVisible = true;
  sessions: WalletSession[] = [];
  /** What the buyer has in front of them. */
  private drawn?: PurchaseView;
  private changed = () => {};
  private arrived = () => {};
  private leave: () => void;

  constructor(readonly browser: Browser, readonly shop: Shop) {
    for (const [key, value] of browser.data) this.seen.set(key, value);
    const alive = <T,>(work: Promise<T>) => work.then((answer) => (this.isGone ? new Promise<never>(() => {}) : answer));
    this.purchase = createPurchase(KEY, {
      storage: () => ({ getItem: (key) => this.seen.get(key) ?? null, setItem: (key, value) => this.write(key, value) }),
      projectID: () => TEST_KEY,
      newID,
      takeOver: () => {
        const order = pendingOrders.readPendingOrder(page.win.localStorage);
        if (order != null) pendingOrders.clearPendingOrder(page.win.localStorage);
        return order;
      },
      read: (purchase) => alive(shop.ask(purchase)),
      end: (purchase, id) => alive(shop.ask(purchase, id)),
      paid: cart.removePaidOrder,
      listen: (changed, arrived) => {
        this.changed = changed;
        this.arrived = arrived;
        return () => {};
      },
      isVisible: () => this.isVisible,
    });
    this.leave = this.purchase.subscribe(() => (this.drawn = this.purchase.view()));
    browser.tabs.add(this);
    const { start } = this.purchase;
    this.purchase.start = (...args) => {
      const read = this.drawn?.news === "warned" ? this.drawn.payments.map(({ id }) => id) : [];
      const request = start(...args);
      if (request?.acceptedAttemptIds.some((id) => !read.includes(id))) shop.unread.push(request.acceptedAttemptIds);
      return request;
    };
  }

  private write(key: string, value: string) {
    if (this.isGone) return;
    this.browser.data.set(key, value);
    this.seen.set(key, value);
    for (const tab of this.browser.tabs) {
      if (tab !== this)
        setTimeout(() => {
          if (tab.isGone) return;
          tab.seen.set(key, this.browser.data.get(key)!);
          tab.changed();
        }, this.browser.lagMs);
    }
  }

  come(isVisible = true) {
    this.isVisible = isVisible;
    if (isVisible) this.arrived();
  }
  /** Gone with everything it was waiting for. */
  close() {
    this.isGone = true;
    this.leave();
    this.browser.tabs.delete(this);
  }
  reload(): Tab {
    this.close();
    return new Tab(this.browser, this.shop);
  }

  openSheet(method: "apple_pay" | "google_pay" = "apple_pay"): WalletSession | undefined {
    const { purchase } = this;
    if (purchase.view().isOpen || cart.readLocalCartLines().length === 0) return undefined;
    const session = startWalletSession({
      projectID: TEST_KEY, locale: "pl-PL", items: [{ id: "mug", quantity: 2 }], isCart: true, purchase, method,
      quote: {
        asked: { country: "PL", code: "lato" }, totalMinor: 4500, currency: "PLN", country: "PL", goods: [], methods: [],
        delivery: undefined, couponMinor: 500, isReplaced: false,
      },
    });
    this.sessions.push(session);
    return session;
  }
  /** The answer, or why there is none. */
  async pay(session = this.sessions.at(-1) ?? this.openSheet()): Promise<string> {
    const answer = session!.pay({ gateway: 1, paymentData: "", paymentMethod: "", transactionIdentifier: "" } as never);
    return answer.then(({ url }) => url ?? "accepted", (error: Error) => error.message);
  }
  /** `/buy`: an order of the cart, for the order page. */
  buy(orderId = newID("c_")) {
    const request = this.purchase.start();
    if (request != null) this.purchase.ordered(request.purchaseId, { id: orderId, lines: cart.getCartLines(), code: "lato" });
    return request && { ...request, orderId };
  }
  kept = () => JSON.parse(this.seen.get(KEY) ?? "[]") as KeptPurchase[];
  news = () => this.purchase.view().news;
  isOpen = () => this.purchase.view().isOpen;
}

const lines = () => cart.readLocalCartLines().map(({ id }) => id);
const fill = (products = [MUG]) =>
  page.win.localStorage.setItem("checkout", JSON.stringify({ products, country: "PL", couponCode: "lato" }));

function world({ lagMs = 0 } = {}) {
  const shop = new Shop();
  globalThis.fetch = shop.receive as typeof fetch;
  const browser = new Browser(lagMs);
  const here = new Tab(browser, shop);
  return { shop, browser, here, there: new Tab(browser, shop) };
}

beforeEach(() => {
  page.win.localStorage.clear();
  fill();
});

const only = <T,>(items: readonly T[]): T => {
  assert.equal(items.length, 1);
  return items[0]!;
};

describe("what the buyer reads and may do", () => {
  type World = ReturnType<typeof world>;
  /** Brings a payment to the state, in `here`. */
  const REACH: Record<string, (w: World) => Promise<unknown>> = {
    sent: async ({ here, shop }) => {
      shop.next = "mute";
      void here.pay();
      await quiet();
    },
    accepted: ({ here }) => here.pay(),
    lost: ({ here, shop }) => ((shop.next = "lostAfter"), here.pay()),
    bank: ({ here, shop }) => ((shop.next = "bank"), here.pay()),
    page: ({ here, shop }) => ((shop.next = "page"), here.pay()),
    warned: async ({ here, shop }) => {
      shop.next = "bank";
      shop.canEnd = false;
      await here.pay();
      await here.purchase.payAnotherWay();
    },
    // The order page of another tab went to the bank.
    ordered: async ({ here, shop }) => {
      const { purchaseId, orderId } = here.buy()!;
      shop.take(purchaseId, { id: "a_1", orderId, method: "page", state: State.OPEN, finishUrl: "https://pay.example/a_1" });
      await here.purchase.look();
    },
  };
  const TABLE: Record<string, { news: PurchaseNews; later?: PurchaseNews; isOpen: boolean }> = {
    sent: { news: "checking", later: "accepted", isOpen: true },
    accepted: { news: "confirming", later: "accepted", isOpen: true },
    lost: { news: "checking", later: "accepted", isOpen: true },
    bank: { news: "bank", isOpen: true },
    page: { news: "page", isOpen: true },
    warned: { news: "warned", isOpen: false },
    ordered: { news: "bank", isOpen: true },
  };

  for (const [state, { news, later = news, isOpen }] of Object.entries(TABLE)) {
    it(`${state}: both tabs, a reload and a new tab read the same, at once and later`, async () => {
      const w = world();
      await REACH[state]!(w);
      await pass(100, 50);
      const again = w.there.reload();
      for (const tab of [w.here, again]) assert.deepEqual([tab.news(), tab.isOpen()], [news, isOpen]);
      await pass(90_000, 5000);
      for (const tab of [w.here, again, new Tab(w.browser, w.shop)]) assert.deepEqual([tab.news(), tab.isOpen()], [later, isOpen], "later");
      assert.deepEqual(lines(), ["line"]);
    });

    it(`${state}: nobody else pays without the warning, also from a sheet that was open before and a tab that knows nothing`, async () => {
      const w = world({ lagMs: 100_000 });
      const sheet = w.there.openSheet()!;
      await REACH[state]!(w);
      const before = w.shop.live().map(({ id }) => id);
      w.shop.next = "accept";
      assert.equal(await w.there.pay(sheet), "busy", "the server says so");
      await quiet();
      assert.deepEqual([w.there.news() != null, w.shop.live().map(({ id }) => id)], [true, before]);
      if (isOpen) {
        assert.deepEqual([w.here.openSheet(), w.here.buy()], [undefined, undefined]);
        return;
      }
      assert.equal(await w.here.pay(w.here.openSheet()), "accepted");
      assert.deepEqual(only(w.shop.second), { id: w.shop.requests.at(-1)!.orderId, live: before, accepted: before });
    });

    for (const [end, said] of [[State.PAID, "paid"], [State.ENDED, "ended"], [State.REFUSED, "failed"]] as const) {
      it(`${state}, then ${said}: said in every tab, and the cart hears of it once`, async () => {
        const w = world();
        await REACH[state]!(w);
        await pass(31_000);
        const { id } = w.here.kept().find(({ attempts }) => attempts.length > 0)!;
        only(w.shop.live()).state = end;
        await pass(65_000, 5000);
        for (const tab of [w.here, w.there]) assert.deepEqual([tab.isOpen(), tab.news()], [false, said]);
        assert.deepEqual(lines(), end === State.PAID ? [] : ["line"]);
        // The next cart has another purchase and nothing to read.
        fill();
        w.there.purchase.say(undefined);
        assert.equal(w.there.news(), undefined);
        assert.equal(w.there.buy()!.purchaseId === id, end !== State.PAID);
      });
    }

    it(`${state}, and nobody can be asked: only that it is not known`, async () => {
      const w = world();
      await REACH[state]!(w);
      w.shop.isDown = true;
      await pass(300_000, 10_000);
      const back = w.here.reload();
      await quiet();
      for (const tab of [back, w.there]) {
        assert.ok(["accepted", "unchecked", "bank", "page", "warned"].includes(tab.news()!), tab.news());
        await tab.purchase.check();
        assert.equal(tab.isOpen(), isOpen);
      }
      assert.deepEqual(lines(), ["line"]);
    });
  }

  it("the bank, and back without paying: the same page, or another way after the gateway ended the payment", async () => {
    for (const how of ["bank", "page"] as const) {
      fill();
      const { here, shop, there } = world();
      shop.next = how;
      const url = await here.pay();
      const back = here.reload();
      await quiet();
      assert.deepEqual([back.news(), back.isOpen(), only([...back.purchase.view().payments]).url], [how, true, url]);
      const ending = back.purchase.payAnotherWay();
      assert.deepEqual([back.news(), back.isOpen()], ["asking", true]);
      await ending;
      assert.deepEqual([back.news(), back.isOpen(), shop.live()], ["ended", false, []]);
      await pass(100, 50);
      assert.equal(there.isOpen(), false);
      shop.next = "accept";
      assert.equal(await back.pay(back.openSheet()), "accepted");
      assert.deepEqual(shop.requests.at(-1)!.acceptedAttemptIds, []);
    }
  });

  it("the gateway refused a payment the buyer gave up: nobody says that it was cancelled", async () => {
    const { here, shop } = world();
    await REACH.warned!({ here, shop } as World);
    only(shop.live()).state = State.REFUSED;
    await here.purchase.check();
    assert.equal(here.news(), "failed");
  });

  it("a refusal never hides the warning, and the warning stays through a reload and a second sheet that is left", async () => {
    const { here, there, shop } = world();
    await REACH.warned!({ here, there, shop } as World);
    await pass(100, 50);
    there.purchase.say("price");
    assert.deepEqual([there.purchase.view().refusal, there.news(), there.purchase.view().payments.length], ["price", "warned", 1]);
    here.openSheet();
    assert.equal(here.news(), "warned");
    const again = here.reload();
    await quiet();
    assert.equal(again.news(), "warned");
  });

  it("a warning that comes behind an open sheet was read by nobody: that sheet pays nothing, the next one names it", async () => {
    const { here, there, shop } = world();
    const sheet = there.openSheet()!;
    await REACH.warned!({ here, there, shop } as World);
    await pass(100, 50);
    const [given] = shop.live();
    assert.equal(there.news(), "warned");
    assert.equal(await there.pay(sheet), "busy");
    assert.deepEqual([shop.requests.length, shop.live()], [1, [given]]);
    await there.pay(there.openSheet());
    assert.deepEqual(shop.requests.at(-1)!.acceptedAttemptIds, [given!.id]);
  });

  it("while a tab asks, a warning of another tab is not on its screen, so nothing starts there", async () => {
    const { here, there, shop } = world();
    shop.next = "bank";
    shop.canEnd = false;
    await here.pay();
    await pass(100, 50);
    const { ask } = shop;
    let answer = () => {};
    shop.ask = async (...args) => (await new Promise<void>((resolve) => (answer = resolve)), ask(...args));
    const asking = there.purchase.check();
    shop.ask = ask;
    await here.purchase.payAnotherWay();
    await pass(100, 50);
    assert.equal(here.news(), "warned");
    assert.deepEqual([there.news(), there.isOpen(), there.purchase.accepted(), there.purchase.isHeldFor("google_pay")], ["asking", true, [], true]);
    assert.deepEqual([there.openSheet(), there.buy()], [undefined, undefined]);
    answer();
    await asking;
    assert.deepEqual([there.news(), there.isOpen(), there.purchase.accepted().length], ["warned", false, 1]);
  });

  for (const [name, end, said] of [["ended", State.ENDED, undefined], ["failed", State.REFUSED, undefined], ["paid", State.PAID, "paid"]] as const) {
    it(`why the last press charged nothing, after a payment that ${name}: it takes the place of any end but "paid"`, async () => {
      const { here, shop } = world();
      await REACH.accepted!({ here, shop } as World);
      only(shop.live()).state = end;
      await here.purchase.look();
      here.purchase.say("price");
      assert.deepEqual([here.news(), here.purchase.view().refusal], [said, "price"]);
    });
  }

  it("an answer to an earlier question that comes last changes nothing", async () => {
    const { here, shop } = world();
    await REACH.accepted!({ here, shop } as World);
    const { ask } = shop;
    let answer = () => {};
    shop.ask = async (...args) => {
      const early = await ask(...args);
      await new Promise<void>((resolve) => (answer = resolve));
      return early;
    };
    const asking = here.purchase.look();
    await quiet();
    shop.ask = ask;
    only(shop.live()).state = State.PAID;
    await pass(1000);
    await here.purchase.look();
    assert.equal(here.news(), "paid");
    answer();
    await asking;
    assert.deepEqual([here.news(), here.isOpen(), lines()], ["paid", false, []]);
  });

  it("paid, and the other payment is charged as well, but nobody hears of it for more than a day: it is still said", async () => {
    const { here, shop } = world();
    await REACH.warned!({ here, shop } as World);
    const given = only(shop.live());
    await here.pay(here.openSheet());
    given.state = State.PAID;
    await here.purchase.check();
    assert.equal(here.news(), "paidWithOpen");
    here.close();
    await pass(DAY_MS + 60_000, DAY_MS);
    const back = new Tab(here.browser, shop);
    await quiet();
    assert.notEqual(back.news(), "paidWithOpen", "it can be paid no more");
    // The next purchase does not make the browser forget it.
    fill();
    assert.ok(back.buy());
    shop.live().find((one) => one !== given)!.state = State.PAID;
    await back.purchase.check();
    assert.equal(back.news(), "paidTwice");
  });

  for (const first of ["the earlier one", "the later one"] as const) {
    it(`two payments after a warning, and ${first} is paid: the other one is still told of, until its end is known`, async () => {
      const { here, there, shop } = world();
      await REACH.warned!({ here, shop } as World);
      const given = only(shop.live());
      shop.next = "bank";
      await here.pay(here.openSheet());
      const chosen = shop.live().find((one) => one !== given)!;
      const [paid, left] = first === "the earlier one" ? [given, chosen] : [chosen, given];
      paid.state = State.PAID;
      await pass(3000);
      for (const tab of [here, there]) {
        const { news, isOpen, payments } = tab.purchase.view();
        assert.deepEqual([news, isOpen, payments.map(({ id, url }) => [id, url])], ["paidWithOpen", false, [[left.id, undefined]]]);
      }
      assert.deepEqual(lines(), []);
      // The buyer goes on shopping, and the next cart is another purchase.
      fill([{ ...MUG, id: "next" }]);
      assert.equal(here.buy()!.acceptedAttemptIds.length, 0);
      left.state = State.PAID;
      await pass(65_000, 5000);
      assert.deepEqual([here.news(), here.purchase.view().payments.length, lines()], ["paidTwice", 2, ["next"]]);
      const later = there.reload();
      await quiet();
      assert.equal(later.news(), "paidTwice", "also after a reload");
    });
  }

  it("one tab learns that it is paid, and the other one cannot ask: both say paid", async () => {
    const { here, there, shop } = world();
    await here.pay();
    await pass(100, 50);
    assert.equal(there.news(), "confirming");
    only(shop.live()).state = State.PAID;
    const { ask } = shop;
    await Promise.all([here.purchase.look(), ((shop.isDown = true), there.purchase.look()), (shop.isDown = false)]);
    shop.ask = ask;
    await pass(100, 50);
    assert.deepEqual([here.news(), there.news(), lines()], ["paid", "paid", []]);
  });

  it("back after a day: the payment holds nobody up any more, and it is still found when it was paid", async () => {
    for (const end of [State.PAID, State.OPEN]) {
      fill();
      const { here, there, shop } = world();
      await here.pay();
      for (const tab of [here, there]) tab.close();
      const attempt = only(shop.live());
      await pass(DAY_MS + 60_000, 60 * 60_000);
      attempt.state = end;
      const back = new Tab(here.browser, shop);
      assert.equal(back.isOpen(), false);
      await quiet();
      assert.deepEqual(lines(), end === State.PAID ? [] : ["line"]);
      // An empty cart without a word would look like a lost one.
      assert.equal(back.news(), end === State.PAID ? "paid" : undefined);
    }
  });

  it("the server never heard of the payment: its name is closed first, so a request that comes later pays nothing", async () => {
    const { here, shop } = world();
    shop.next = "late";
    const paying = here.pay();
    await pass(26_000);
    assert.deepEqual([await paying, here.news()], ["unknown", "checking"]);
    await pass(12_000);
    assert.deepEqual([here.news(), here.isOpen(), shop.live()], ["ended", false, []]);
  });

  it("a cart that is emptied is another purchase, unless the one before can still be paid", async () => {
    const { here, shop } = world();
    const { purchaseId } = here.buy()!;
    here.purchase.emptied();
    assert.notEqual(here.buy()!.purchaseId, purchaseId);
    shop.next = "bank";
    await here.pay(here.openSheet());
    here.purchase.emptied();
    assert.equal(here.news(), "bank");
  });

  it("an order for cash on delivery: it is placed, so its lines go, and nothing is said about a payment", async () => {
    const { here, there, shop } = world();
    const { purchaseId, orderId } = here.buy()!;
    shop.take(purchaseId, { id: orderId, method: "cash_on_delivery", state: State.OPEN });
    here.come();
    await pass(6000);
    here.come();
    await quiet();
    assert.deepEqual([lines(), here.news(), there.news(), here.isOpen()], [[], undefined, undefined, false]);
  });

  it("two tabs learn of a payment at the same time: its lines are taken out once", async () => {
    const { here, there, shop } = world({ lagMs: 5000 });
    here.buy();
    const { purchaseId, orderId } = here.buy()!;
    await pass(6000);
    shop.take(purchaseId, { id: "a_1", orderId, method: "page", state: State.PAID });
    // One more of the same mug since the order.
    fill([{ ...MUG, quantity: 3 }]);
    await Promise.all([here.purchase.look(), there.purchase.look()]);
    assert.deepEqual(cart.readLocalCartLines().map(({ quantity }) => quantity), [1]);
  });

  it("only InPost's own button goes on with a payment of InPost that is open", async () => {
    const { here, shop } = world();
    const { purchaseId } = here.purchase.start("inpost_pay")!;
    here.purchase.ordered(purchaseId, { method: "inpost_pay", lines: cart.getCartLines(), code: null });
    shop.take(purchaseId, { id: "ip_1", method: "inpost_pay", state: State.OPEN });
    await here.purchase.look();
    assert.deepEqual([here.isOpen(), here.purchase.isHeldFor("inpost_pay"), here.purchase.isHeldFor("revolut_pay")], [true, false, true]);
    only(shop.live()).state = State.PAID;
    await here.purchase.look();
    assert.deepEqual([here.news(), lines()], ["paid", []], "the server made the order, and its lines are known");
  });

  it("the page is hidden: nobody is asked, and the buyer's return asks at once", async () => {
    const { here, there, shop } = world();
    there.close();
    await here.pay();
    here.come(false);
    shop.looks = 0;
    await pass(300_000, 10_000);
    assert.equal(shop.looks, 0);
    only(shop.live()).state = State.PAID;
    here.come();
    await quiet();
    assert.deepEqual([shop.looks, here.news()], [1, "paid"]);
  });

  it("asks at 2, 7, 17, 31 and 47 seconds, then once a minute; a cart without an order asks nothing", async () => {
    const { here, there, shop } = world();
    there.close();
    await pass(200_000, 10_000);
    assert.equal(shop.looks, 0);
    const start = Date.now();
    const at: number[] = [];
    const { ask } = shop;
    shop.ask = (...args) => (at.push(Math.floor((Date.now() - start) / 1000)), ask(...args));
    const back = here.reload();
    await back.pay();
    await pass(200_000, 100);
    assert.deepEqual(at, [2, 7, 17, 31, 47, 107, 167]);
  });

  it("a storage that refuses every write: the page still holds one payment at a time", async () => {
    const { here, there, shop, browser } = world();
    there.close();
    browser.data.set = () => {
      throw new Error("QuotaExceededError");
    };
    shop.next = "lostAfter";
    assert.equal(await here.pay(), "unknown");
    assert.deepEqual([here.isOpen(), here.openSheet()], [true, undefined]);
    only(shop.live()).state = State.PAID;
    await pass(3000);
    assert.equal(here.news(), "paid");
  });

  it("an order of a version before this one is taken over once, and paid with the code of the cart", async () => {
    const { shop, browser, here, there } = world();
    for (const tab of [here, there]) tab.close();
    const order = { orderId: "c_old", projectId: TEST_KEY, cartProjectId: TEST_KEY, lines: [{ id: "line", quantity: 2 }], ts: Date.now() };
    page.win.localStorage.setItem(OLD_KEY, JSON.stringify(order));
    const tab = new Tab(browser, shop);
    await quiet();
    assert.deepEqual([tab.isOpen(), tab.news(), page.win.localStorage.getItem(OLD_KEY)], [false, undefined, null]);
    shop.take("c_old", { id: "a_1", orderId: "c_old", method: "page", state: State.PAID });
    await pass(61_000, 10_000);
    tab.come();
    await quiet();
    assert.deepEqual([lines(), tab.news()], [[], "paid"]);
  });
});

describe("two tabs and one buyer who does anything", () => {
  /** A small generator, so a sequence that fails can be run again by its number. */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const SEQUENCES = Number(process.env.PURCHASE_SEQUENCES ?? 150);
  const FIRST = Number(process.env.PURCHASE_FIRST ?? 1);
  const ACTIONS = [
    "sheet", "sheets", "sheets", "both", "both", "pay", "pay", "pay", "check", "other", "other", "finish", "reload", "hide", "come",
    "time", "time", "day", "confirm", "confirm all", "cancel", "again", "again", "buy", "order page", "order page", "down", "empty",
  ] as const;

  const reached = new Map<string, number>();
  for (const lagMs of [0, 40, 5000]) {
    it(`${SEQUENCES} sequences, and a tab reads what the other one wrote after ${lagMs} ms`, async () => {
      for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) {
        const pick = random(seed * 7919 + lagMs);
        const one = <T,>(items: readonly T[]) => items[Math.floor(pick() * items.length)]!;
        fill();
        const { shop, here, there } = world({ lagMs });
        const tabs = [here, there];
        const orders: { purchaseId: string; orderId: string }[] = [];
        const log: string[] = [];
        const fail = (why: string): never => assert.fail(`sequence ${seed}: ${why}\n${log.join("\n")}`);
        const pay = (tab: Tab, session: WalletSession | undefined) => {
          if (session != null) void tab.pay(session);
        };
        let paidMug = false;

        for (let step = 0; step < 16; step++) {
          const at = pick() < 0.5 ? 0 : 1;
          const tab = tabs[at]!;
          const what = one(ACTIONS);
          shop.next = one(["accept", "accept", "refuse", "bank", "page", "lostBefore", "lostAfter", "late", "mute"]);
          shop.canEnd = pick() < 0.5;
          log.push(`${at} ${what} ${shop.next}${shop.canEnd ? "" : " cannot end"} | ${tabs.map((one) => `${one.news() ?? "-"}${one.isOpen() ? " open" : ""}`).join(" / ")}`);
          if (what === "sheet") tab.openSheet();
          if (what === "sheets") for (const each of tabs) each.openSheet();
          if (what === "both") for (const each of tabs) pay(each, each.sessions.at(-1));
          // Not awaited: the other tab goes on meanwhile.
          if (what === "pay" && tab.sessions.length > 0) pay(tab, one(tab.sessions));
          // The buyer read the warning and pays all the same.
          if (what === "again" && tab.news() === "warned") pay(tab, tab.openSheet());
          if (what === "check") void tab.purchase.check();
          if (what === "other") void tab.purchase.payAnotherWay();
          if (what === "finish") {
            const id = tab.purchase.view().payments.find(({ url }) => url != null)?.id;
            const attempt = id == null ? undefined : shop.attempt(id);
            if (attempt?.state === State.OPEN) attempt.state = State.PAID;
          }
          if (what === "reload") tabs[at] = tab.reload();
          if (what === "hide") tab.come(false);
          if (what === "come") tab.come();
          if (what === "time") await pass(one([2000, 20_000, 60_000]), 2000);
          if (what === "day" && pick() < 0.4) {
            await pass(DAY_MS + 60_000, 6 * 60 * 60_000);
          }
          if (what === "confirm" || what === "cancel") {
            const open = shop.live().filter(({ state }) => state === State.OPEN);
            if (open.length > 0) one(open).state = what === "confirm" ? State.PAID : one([State.ENDED, State.REFUSED]);
          }
          // The bank confirms everything at once, also what the buyer gave up.
          if (what === "confirm all") for (const each of shop.live()) if (each.state === State.OPEN) each.state = State.PAID;
          if (what === "buy" && lines().length > 0) {
            const made = tab.buy();
            // `/buy` asks the server as well.
            if (made != null) orders.push(made);
          }
          if (what === "order page" && orders.length > 0) {
            // The buyer reads the warning there, and accepts it or not.
            const { purchaseId, orderId } = one(orders);
            const accepted = pick() < 0.5 ? shop.of(purchaseId).filter(({ isStopAsked }) => isStopAsked).map(({ id }) => id) : [];
            shop.take(purchaseId, { id: `a_${seed}_${step}`, orderId, method: "page", state: State.OPEN, finishUrl: "https://pay.example/a" }, accepted);
          }
          if (what === "down") shop.isDown = !shop.isDown;
          if (what === "empty" && pick() < 0.3) {
            page.win.localStorage.setItem("checkout", JSON.stringify({ products: [], country: "PL" }));
            tab.purchase.emptied();
            fill();
          }
          // A person needs a moment, and a request can take longer than that.
          await pass(50, 50);
          if (pick() < 0.5) await quiet();
          for (const each of tabs) {
            const { news = "-", payments, isOpen } = each.purchase.view();
            reached.set(news, (reached.get(news) ?? 0) + 1);
            const states = payments.map(({ id }) => shop.attempt(id)?.state);
            if (news === "paid" && states[0] !== State.PAID) fail(`"paid" about a payment that is ${states[0]}`);
            // Paid wins later over an end.
            if ((news === "ended" || news === "failed") && ![State.ENDED, State.REFUSED, State.PAID].includes(states[0] as 2)) fail(`"${news}" about a payment that is ${states[0]}`);
            if (news === "ended" && states[0] === State.REFUSED) fail("a refusal is no cancellation");
            if (isOpen && lines().length === 0 && news === "paid") fail("a paid purchase holds the next one");
          }
          paidMug ||= shop.all().some(({ state }) => state === State.PAID);
          if (lines().length === 0 && !paidMug) fail("the cart is empty and nothing is paid");
          if (lines().length === 0) fill();
          if (shop.unread.length > 0) fail(`a payment accepts what the buyer did not read: ${shop.unread[0]!.join()}`);
        }
        for (const { live, accepted, id } of shop.second) {
          const purchase = [...new Set(shop.all())].find((one) => one.id === id);
          const same = live.filter((other) => shop.of([...orders, ...shop.requests].find(({ orderId }) => orderId === (purchase?.orderId ?? id))?.purchaseId ?? "").some((one) => one.id === other));
          const unread = same.filter((other) => !accepted.includes(other) && Date.now() - shop.attempt(other)!.at < DAY_MS);
          if (unread.length > 0) fail(`${id} began while ${unread.join()} could be paid, without its warning`);
        }

        // Everything answers again, sometimes the bank confirms what is left, and the time passes.
        shop.isDown = false;
        if (pick() < 0.3) for (const each of shop.live()) if (each.state === State.OPEN) each.state = State.PAID;
        for (const tab of tabs) tab.come();
        await pass(130_000, 5000);
        const views = tabs.map(({ purchase }) => purchase.view());
        for (const { news = "-" } of views) reached.set(news, (reached.get(news) ?? 0) + 1);
        if (views[0]!.isOpen !== views[1]!.isOpen) fail(`the tabs do not agree: ${JSON.stringify(views)}`);
        for (const { news, isOpen } of views)
          if (isOpen && !["accepted", "unchecked", "bank", "page"].includes(news!)) fail(`the buyer has nothing to press: ${news}`);
        for (const tab of tabs) tab.close();
      }
    });
  }
  it("the sequences reach everything the buyer can read", () => {
    for (const news of ["confirming", "checking", "accepted", "unchecked", "bank", "page", "warned", "ended", "paid", "failed", "paidWithOpen", "paidTwice"])
      assert.ok((reached.get(news) ?? 0) > 2, `${news}: ${JSON.stringify([...reached])}`);
  });
});
