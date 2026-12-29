import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import {
  OneClickAuthorizePaymentRequestSchema,
  OneClickAuthorizePaymentResponse_Outcome as Outcome,
  OneClickAuthorizePaymentResponseSchema,
  type OneClickAuthorizePaymentRequest,
} from "src/gen/proto/public/v1/public_api_pb";
import type { OrderEnd, OrderState, Purchase, PurchaseNews, PurchaseOrder, PurchaseStep } from "./purchase";
import type { WalletSession } from "./wallet-session";

/*
 * Who owns a purchase, with the real functions of two tabs (`createPurchase`, `startWalletSession`, and the cart they
 * change) and a shop that answers like ours. The clock is a fake one.
 */

const page = setupReactPage();
const KEY = "bitsnap-pending-order";
const MUG = { id: "line", productID: "mug", quantity: 2 };

let createPurchase: typeof import("./purchase.ts").createPurchase;
let startWalletSession: typeof import("./wallet-session.ts").startWalletSession;
let newOrderID: typeof import("./order-id.ts").newOrderID;
let cart: typeof import("./CartProvider.tsx");
const original = { error: console.error, warn: console.warn };

before(async () => {
  ({ createPurchase } = await import("./purchase.ts"));
  ({ startWalletSession } = await import("./wallet-session.ts"));
  ({ newOrderID } = await import("./order-id.ts"));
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

/** The shop: one payment for a name, and another order of the purchase only when the earlier one ended or the buyer was warned. */
class Shop {
  orders = new Map<string, { status: OrderState; canEnd: boolean; at?: "bank" | "page" }>();
  names = new Map<string, "sent" | "ended">();
  /** What the gateway does with the next payment. */
  next: "accept" | "refuse" | "bank" | "page" | "lostBefore" | "lostAfter" | "late" | "mute" = "accept";
  isDown = false;
  canEnd = true;
  requests: OneClickAuthorizePaymentRequest[] = [];
  problems: string[] = [];

  state = (id: string): OrderState => this.orders.get(id)?.status ?? "missing";
  private live = () => [...this.orders].filter(([, { status }]) => status !== "canceled").map(([id]) => id);

  look = async ({ orderId }: PurchaseOrder): Promise<OrderState> => {
    await turn();
    if (this.isDown) throw new Error("down");
    return this.state(orderId);
  };
  end = async ({ orderId }: PurchaseOrder): Promise<OrderEnd> => {
    await turn();
    if (this.isDown) throw new Error("down");
    const order = this.orders.get(orderId);
    if (order?.status === "paid") return "paid";
    if (order == null) {
      if (this.names.get(orderId) === "sent") return "open";
      this.names.set(orderId, "ended");
      return "ended";
    }
    if (order.status === "canceled") return "ended";
    if (!order.canEnd) return "open";
    order.status = "canceled";
    return "ended";
  };

  /** The payment arrives. Answers like `AuthorizeOneClickPayment`. */
  private take(request: OneClickAuthorizePaymentRequest, how: Shop["next"]): Response {
    const { orderId = "", replacesOrderId, acceptsSecondCharge } = request;
    if (this.names.has(orderId)) {
      return this.names.get(orderId) === "ended" ? refuse("failed_precondition", "payment_ended") : refuse("already_exists", "payment_open");
    }
    if (replacesOrderId != null && this.state(replacesOrderId) === "paid") return refuse("failed_precondition", "already_paid");
    const others = this.live();
    if (others.length > 0 && !acceptsSecondCharge) this.problems.push(`${orderId} was sent while ${others.join()} can be paid`);
    this.names.set(orderId, "sent");
    if (how === "refuse") {
      this.orders.set(orderId, { status: "canceled", canEnd: true });
      return refuse("internal", "payment_refused");
    }
    const at = how === "bank" || how === "page" ? how : undefined;
    this.orders.set(orderId, { status: "open", canEnd: this.canEnd, at });
    const outcome = at == null ? Outcome.ACCEPTED : at === "bank" ? Outcome.NEXT_STEP : Outcome.OTHER_PAGE;
    return new Response(
      toBinary(
        OneClickAuthorizePaymentResponseSchema,
        create(OneClickAuthorizePaymentResponseSchema, { isSuccess: true, orderId, outcome, redirectUrl: at && `https://pay.example/${orderId}` }),
      ) as BodyInit,
      { status: 200, headers: { "Content-Type": "application/proto" } },
    );
  }

  fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    if (!String(input).endsWith("/AuthorizeOneClickPayment")) return new Response(null, { status: 202 });
    const request = fromBinary(OneClickAuthorizePaymentRequestSchema, new Uint8Array(await new Response(init?.body).arrayBuffer()));
    this.requests.push(request);
    const how = this.next;
    if (this.isDown || how === "lostBefore") throw new TypeError("Failed to fetch");
    if (how === "late") {
      // On its way for longer than the page waits.
      setTimeout(() => void this.take(request, "accept"), 30_000);
      return new Promise(() => {});
    }
    const answer = this.take(request, how);
    if (how === "lostAfter") throw new TypeError("Failed to fetch");
    return how === "mute" ? new Promise(() => {}) : answer;
  };
}
const refuse = (code: string, message: string) =>
  new Response(JSON.stringify({ code, message }), { status: 400, headers: { "Content-Type": "application/json" } });

/** The browser: one storage for its tabs. `lag`: a tab reads what another one wrote only after a while, and there are no locks. */
class Browser {
  tabs = new Set<Tab>();
  data = new Map<string, string>();
  private queue: Promise<unknown> = Promise.resolve();
  constructor(readonly lag: boolean) {}
  locks = {
    request: (_name: string, work: () => unknown) => (this.queue = this.queue.then(work)),
  } as unknown as Pick<LockManager, "request">;
}

class Tab {
  purchase: Purchase;
  /** What this tab has read, when it lags. */
  private seen = new Map<string, string>();
  private isGone = false;
  isVisible = true;
  sessions: WalletSession[] = [];
  private changed = () => {};
  private arrived = () => {};
  private leaving = () => {};
  private leave: () => void;

  constructor(readonly browser: Browser, readonly shop: Shop) {
    for (const [key, value] of browser.data) this.seen.set(key, value);
    const alive = <T,>(work: Promise<T>) => (this.isGone ? new Promise<never>(() => {}) : work);
    this.purchase = createPurchase(KEY, {
      storage: () => this.storage,
      locks: browser.lag ? undefined : browser.locks,
      projectID: () => TEST_KEY,
      newOrderID,
      look: (order) => alive(shop.look(order)),
      end: (order) => alive(shop.end(order)),
      paid: (order) => {
        paidOrders.push(order.orderId);
        const { products, ...rest } = JSON.parse(page.win.localStorage.getItem("checkout")!) as { products: (typeof MUG)[] };
        const ids = new Set(order.lines.map(({ id }) => id));
        page.win.localStorage.setItem("checkout", JSON.stringify({ ...rest, products: products.filter(({ id }) => !ids.has(id)) }));
      },
      listen: (changed, arrived, leaving) => {
        this.leaving = leaving;
        this.changed = changed;
        this.arrived = arrived;
        return () => {};
      },
      isVisible: () => this.isVisible,
    });
    this.leave = this.purchase.subscribe(() => {});
    browser.tabs.add(this);
  }

  private storage = {
    getItem: (key: string) => (this.browser.lag ? this.seen : this.browser.data).get(key) ?? null,
    setItem: (key: string, value: string) => this.write(key, value),
    removeItem: (key: string) => this.write(key, undefined),
  };
  private write(key: string, value: string | undefined) {
    if (this.isGone) return;
    const { data } = this.browser;
    const put = (map: Map<string, string>, now = value) => (now == null ? map.delete(key) : map.set(key, now));
    put(data);
    put(this.seen);
    for (const tab of this.browser.tabs) {
      setTimeout(() => {
        if (tab.isGone) return;
        put(tab.seen, data.get(key));
        if (tab !== this) tab.changed();
      }, this.browser.lag ? 40 : 0);
    }
  }

  come(isVisible = true) {
    this.isVisible = isVisible;
    if (isVisible) this.arrived();
  }
  /** Its page goes in order, which a closed or killed browser does not tell. */
  go() {
    this.leaving();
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

  openSheet(): WalletSession | undefined {
    const { purchase } = this;
    if (purchase.view().isOpen || cart.readLocalCartLines().length === 0) return undefined;
    purchase.say(undefined);
    const session = startWalletSession({
      projectID: TEST_KEY, locale: "pl-PL", items: [{ id: "mug", quantity: 2 }], isCart: true, purchase,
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
  order = () => JSON.parse(this.storage.getItem(KEY) ?? "null") as (PurchaseOrder & { earlier?: PurchaseOrder[] }) | null;
  news = () => this.purchase.view().news;
  isOpen = () => this.purchase.view().isOpen;
}

let paidOrders: string[] = [];
const lines = () => cart.readLocalCartLines().map(({ id }) => id);
const fill = () =>
  page.win.localStorage.setItem("checkout", JSON.stringify({ products: [MUG], country: "PL", couponCode: "lato" }));

function world({ lag = false } = {}) {
  const shop = new Shop();
  globalThis.fetch = shop.fetch as typeof fetch;
  const browser = new Browser(lag);
  return { shop, browser, here: new Tab(browser, shop), there: new Tab(browser, shop) };
}

beforeEach(() => {
  page.win.localStorage.clear();
  paidOrders = [];
  fill();
});

const last = <T,>(items: Iterable<T>): T => [...items].at(-1)!;

describe("the state table of a purchase", () => {
  /** Brings a purchase to the state, in `here`. */
  const REACH: Record<PurchaseStep | "warned" | "gone", (w: ReturnType<typeof world>) => Promise<unknown>> = {
    buying: ({ here }) => here.purchase.claim({ step: "buying", projectId: TEST_KEY, lines: [{ id: "line", quantity: 2 }], code: "lato" }),
    sending: async ({ here, shop }) => {
      shop.next = "mute";
      void here.pay();
      await quiet();
    },
    accepted: ({ here }) => here.pay(),
    unknown: ({ here, shop }) => ((shop.next = "lostAfter"), here.pay()),
    bank: ({ here, shop }) => ((shop.next = "bank"), here.pay()),
    page: ({ here, shop }) => ((shop.next = "page"), here.pay()),
    warned: async ({ here, shop }) => {
      shop.next = "bank";
      shop.canEnd = false;
      await here.pay();
      await here.purchase.payAnotherWay();
    },
    // The tab that sent the payment was closed before the answer.
    gone: async ({ here, shop }) => {
      shop.next = "mute";
      void here.pay();
      await quiet();
      here.close();
    },
  };
  type Row = {
    /** What this tab and another one read at once, after a while, and after a reload. */
    here?: PurchaseNews;
    there?: PurchaseNews;
    later: PurchaseNews | undefined;
    /** Whether another payment, or the way to the checkout, may start. */
    isOpen: boolean;
    /** The server says so, whatever the state. */
    paid: PurchaseNews | undefined;
    canceled: PurchaseNews | undefined;
  };
  const TABLE: Record<keyof typeof REACH, Row> = {
    buying: { here: undefined, there: "busy", later: undefined, isOpen: true, paid: undefined, canceled: undefined },
    sending: { here: "confirming", there: "busy", later: "unchecked", isOpen: true, paid: "paid", canceled: "failed" },
    accepted: { here: "confirming", there: "confirming", later: "accepted", isOpen: true, paid: "paid", canceled: "failed" },
    unknown: { here: "checking", there: "checking", later: "unchecked", isOpen: true, paid: "paid", canceled: "failed" },
    bank: { here: "bank", there: "bank", later: "bank", isOpen: true, paid: "paid", canceled: "failed" },
    page: { here: "page", there: "page", later: "page", isOpen: true, paid: "paid", canceled: "failed" },
    warned: { here: "warned", there: "warned", later: "warned", isOpen: false, paid: "paid", canceled: "ended" },
    gone: { there: "busy", later: "unchecked", isOpen: true, paid: "paid", canceled: "failed" },
  };

  for (const [state, row] of Object.entries(TABLE) as [keyof typeof REACH, Row][]) {
    const isGone = state === "gone";

    it(`${state}: both tabs, a reload and a new tab read the same`, async () => {
      const w = world();
      await REACH[state](w);
      await pass(100, 50);
      if (!isGone) assert.deepEqual([w.here.news(), w.here.isOpen()], [row.here, row.isOpen]);
      assert.deepEqual([w.there.news(), w.there.isOpen()], [row.there, row.isOpen]);
      if (state !== "buying") {
        const again = w.there.reload();
        await quiet();
        assert.deepEqual([again.news(), again.isOpen()], [row.there, row.isOpen]);
      }
      // The order of a payment that is on its way arrives, and nobody confirms it.
      await pass(90_000, 5000);
      const after = new Tab(w.browser, w.shop);
      await quiet();
      for (const tab of [...(isGone ? [] : [w.here]), after]) {
        assert.deepEqual([tab.news(), tab.isOpen()], [row.later, state !== "buying" && row.isOpen], "later");
      }
      assert.deepEqual(lines(), ["line"]);
    });

    it(`${state}: nothing else starts while it is open, in no tab, also from a sheet that was open before`, async () => {
      const w = world();
      const sheet = w.there.openSheet()!;
      await REACH[state](w);
      const sent = w.shop.requests.length;
      w.shop.next = "accept";
      const buy = () => w.there.purchase.claim({ step: "buying", projectId: TEST_KEY, lines: [], code: undefined });
      if (row.isOpen) {
        assert.equal(await buy(), undefined);
        assert.equal(await w.there.pay(sheet), "busy");
        assert.equal(w.shop.requests.length, sent);
      } else {
        const earlier = w.here.order()!.orderId;
        assert.equal(await w.there.pay(sheet), "accepted");
        const { replacesOrderId, acceptsSecondCharge } = w.shop.requests.at(-1)!;
        assert.deepEqual([replacesOrderId, acceptsSecondCharge], [earlier, true]);
      }
      assert.deepEqual(w.shop.problems, []);
    });

    for (const [status, expected] of [["paid", row.paid], ["canceled", row.canceled]] as const) {
      if (state === "buying") continue;
      it(`${state}, then ${status}: said in every tab, and the cart hears of it once`, async () => {
        const w = world();
        await REACH[state](w);
        if (state === "sending") await pass(31_000, 1000);
        last(w.shop.orders.values()).status = status;
        await pass(125_000, 5000);
        for (const tab of [...(isGone ? [] : [w.here]), w.there]) assert.deepEqual([tab.isOpen(), tab.order()], [false, null]);
        if (!isGone) assert.equal(w.here.news(), expected);
        // The other tab reads it too. When it was not the one that asked, it says only that something is paid.
        assert.ok([expected, status === "paid" ? expected : undefined].includes(w.there.news()), w.there.news());
        assert.deepEqual([lines(), paidOrders.length], status === "paid" ? [[], 1] : [["line"], 0]);
      });
    }
  }

  it("the page goes while the way to the checkout is made: a reload is not held up by it, and a payment that was sent stays", async () => {
    const { here, there } = world();
    const claim = () => here.purchase.claim({ step: "buying", projectId: TEST_KEY, lines: [], code: undefined });
    await claim();
    there.go();
    assert.equal(here.isOpen(), true, "only its own page ends it");
    here.go();
    const back = here.reload();
    await quiet();
    assert.deepEqual([back.isOpen(), back.news(), there.isOpen()], [false, undefined, false]);
    void back.pay(back.openSheet());
    await quiet();
    back.go();
    assert.equal(there.isOpen(), true);
  });

  it("the bank, and back without paying: the same page, or another way after the payment was ended", async () => {
    for (const how of ["bank", "page"] as const) {
      fill();
      const { here, shop, there } = world();
      shop.next = how;
      const url = await here.pay();
      const back = here.reload();
      await quiet();
      assert.deepEqual(back.purchase.view(), { news: how, isOpen: true, url });
      const ending = back.purchase.payAnotherWay();
      assert.deepEqual([back.news(), back.isOpen()], ["asking", true]);
      await ending;
      assert.deepEqual([back.news(), back.isOpen(), last(shop.orders.values()).status], ["ended", false, "canceled"]);
      await pass(100, 50);
      assert.equal(there.isOpen(), false);
      shop.next = "accept";
      assert.equal(await back.pay(back.openSheet()), "accepted");
      assert.equal(shop.requests.at(-1)!.replacesOrderId, undefined, "the ended one is nobody's business any more");
    }
  });

  it("the end cannot be confirmed: the buyer is warned, and whatever is paid first empties the cart once", async () => {
    const { here, shop } = world();
    shop.next = "bank";
    shop.canEnd = false;
    await here.pay();
    const [first] = shop.orders.keys();
    await here.purchase.payAnotherWay();
    assert.equal(here.news(), "warned");
    shop.next = "accept";
    assert.equal(await here.pay(here.openSheet()), "accepted");
    assert.equal(here.news(), "confirming", "the newest one is told");
    // The page of the bank was still open somewhere, and now the bank can end it as well.
    shop.orders.get(first!)!.canEnd = true;
    last(shop.orders.values()).status = "paid";
    await pass(8000);
    assert.deepEqual([here.news(), lines(), paidOrders.length], ["paid", [], 1]);
    assert.equal(shop.state(first!), "canceled", "the payment that was given up is ended once the other one is paid");
  });

  it("an earlier payment that turns out to be paid stops the new one before it is made", async () => {
    const { here, shop } = world();
    shop.next = "bank";
    shop.canEnd = false;
    await here.pay();
    await here.purchase.payAnotherWay();
    const sheet = here.openSheet()!;
    last(shop.orders.values()).status = "paid";
    assert.equal(await here.pay(sheet), "busy");
    await quiet();
    assert.deepEqual([shop.orders.size, here.news(), lines()], [1, "paid", []]);
  });

  it("the server never heard of the payment: its name is closed first, so a request that comes later pays nothing", async () => {
    const { here, shop } = world();
    shop.next = "late";
    const paying = here.pay();
    await pass(24_000);
    // The page gives up at 25 s, the look-up starts, and the request arrives at 30 s.
    await pass(3000);
    assert.equal(await paying, "unknown");
    await pass(2000);
    assert.equal(shop.names.get(shop.requests[0]!.orderId!), "ended");
    assert.deepEqual([here.news(), here.isOpen()], ["failed", false]);
    await pass(10_000);
    assert.deepEqual([shop.orders.size, shop.problems], [0, []]);
  });

  it("no answer from anybody: checked for as long as it takes, and the buyer always has something to press", async () => {
    const { here, shop } = world();
    shop.next = "lostAfter";
    assert.equal(await here.pay(), "unknown");
    shop.isDown = true;
    await pass(600_000, 10_000);
    assert.deepEqual([here.news(), here.isOpen()], ["unchecked", true]);
    await here.purchase.check();
    assert.deepEqual([here.news(), here.isOpen()], ["unchecked", true]);
    await here.purchase.payAnotherWay();
    assert.deepEqual([here.news(), here.isOpen()], ["warned", false]);
    shop.isDown = false;
    last(shop.orders.values()).status = "paid";
    await here.purchase.check();
    assert.deepEqual([here.news(), lines()], ["paid", []]);
  });

  it("an order of the checkout stays with its own lines and code through a payment that is refused", async () => {
    const { here, shop } = world();
    const claim = await here.purchase.claim({ step: "buying", projectId: TEST_KEY, lines: [{ id: "old", quantity: 1 }], code: "stary" });
    await here.purchase.bought(claim!.orderID, { orderId: "c_checkout", projectId: TEST_KEY, cartProjectId: TEST_KEY, lines: [], ts: Date.now() });
    const before = here.order();
    assert.deepEqual([before?.orderId, before?.lines, before?.code, before?.step], ["c_checkout", [{ id: "old", quantity: 1 }], "stary", undefined]);
    shop.next = "refuse";
    assert.equal(await here.pay(), "failed");
    assert.deepEqual([here.order(), here.news()], [before, "failed"]);
    shop.next = "accept";
    await here.pay();
    assert.deepEqual(here.order()?.earlier, [before]);
  });

  it("the page is hidden: nobody is asked, and the buyer's return asks at once", async () => {
    const { here, there, shop } = world();
    there.close();
    await here.pay();
    here.come(false);
    let asked = 0;
    const { look } = shop;
    shop.look = (order) => (asked++, look(order));
    await pass(300_000, 10_000);
    assert.equal(asked, 0);
    shop.orders.values().next().value!.status = "paid";
    here.come();
    await quiet();
    assert.deepEqual([asked, here.news()], [1, "paid"]);
  });

  it("asks at 2, 7, 17 and 37 seconds, then once a minute", async () => {
    const { here, there, shop } = world();
    there.close();
    const start = Date.now();
    const at: number[] = [];
    const { look } = shop;
    shop.look = (order) => (at.push(Math.floor((Date.now() - start) / 1000)), look(order));
    await here.pay();
    await pass(200_000, 100);
    assert.deepEqual(at, [2, 7, 17, 37, 97, 157]);
  });

  it("a storage that refuses every write: the page still holds one payment at a time", async () => {
    const { here, shop, browser } = world();
    browser.data.set = () => {
      throw new Error("QuotaExceededError");
    };
    shop.next = "lostAfter";
    assert.equal(await here.pay(), "unknown");
    assert.deepEqual([here.isOpen(), here.openSheet()], [true, undefined]);
    last(shop.orders.values()).status = "paid";
    await pass(3000);
    assert.equal(here.news(), "paid");
  });

  it("an order from a version before this one is read, and paid with the code of the cart", async () => {
    const { shop, browser, here } = world();
    here.close();
    browser.data.set(KEY, JSON.stringify({ orderId: "c_old", projectId: TEST_KEY, cartProjectId: TEST_KEY, lines: [{ id: "line", quantity: 2 }], ts: Date.now() }));
    shop.orders.set("c_old", { status: "open", canEnd: false });
    const tab = new Tab(browser, shop);
    await quiet();
    assert.deepEqual([tab.isOpen(), tab.news()], [false, undefined]);
    shop.orders.get("c_old")!.status = "paid";
    await pass(61_000, 10_000);
    tab.come();
    await quiet();
    assert.deepEqual([tab.order(), lines(), tab.news()], [null, [], undefined]);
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

  for (const lag of [false, true]) {
    it(`${SEQUENCES} sequences ${lag ? "without locks, with a storage that lags" : "with locks"}`, async () => {
      const reached = new Map<string, number>();
      for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) {
        const pick = random(seed * 7919 + (lag ? 1 : 0));
        const one = <T,>(items: readonly T[]) => items[Math.floor(pick() * items.length)]!;
        fill();
        paidOrders = [];
        const { shop, browser } = world({ lag });
        for (const tab of [...browser.tabs]) tab.close();
        const tabs = [new Tab(browser, shop), new Tab(browser, shop)];
        const log: string[] = [];
        const fail = (why: string): never => assert.fail(`sequence ${seed}: ${why}\n${log.join("\n")}`);

        for (let step = 0; step < 14; step++) {
          const at = pick() < 0.5 ? 0 : 1;
          const tab = tabs[at]!;
          const what = one(["sheet", "sheets", "sheets", "both", "both", "both", "pay", "pay", "pay", "check", "other", "finish", "reload", "hide", "come", "time", "time", "confirm", "cancel", "buy", "down"]);
          shop.next = one(["accept", "accept", "refuse", "bank", "page", "lostBefore", "lostAfter", "late", "mute"]);
          shop.canEnd = pick() < 0.6;
          log.push(`${at} ${what} ${shop.next}${shop.canEnd ? "" : " cannot end"} | ${tabs.map((one) => `${one.news() ?? "-"}${one.isOpen() ? " open" : ""}`).join(" / ")}`);
          if (what === "sheet") tab.openSheet();
          if (what === "sheets") for (const each of tabs) each.openSheet();
          if (what === "both") for (const each of tabs) if (each.sessions.length > 0) void each.pay();
          // Not awaited: the other tab goes on meanwhile.
          if (what === "pay" && tab.sessions.length > 0) void tab.pay(one(tab.sessions));
          if (what === "check") void tab.purchase.check();
          if (what === "other") void tab.purchase.payAnotherWay();
          if (what === "finish") {
            const id = tab.purchase.view().url?.split("/").at(-1);
            const order = id == null ? undefined : shop.orders.get(id);
            if (order?.status === "open") order.status = "paid";
          }
          if (what === "reload") tabs[at] = tab.reload();
          if (what === "hide") tab.come(false);
          if (what === "come") tab.come();
          if (what === "time") await pass(one([2000, 20_000, 60_000]), 2000);
          if (what === "confirm" || what === "cancel") {
            const open = [...shop.orders.values()].filter(({ status, at }) => status === "open" && at == null);
            if (open.length > 0) one(open).status = what === "confirm" ? "paid" : "canceled";
          }
          if (what === "buy") {
            // An order of the checkout has no name that two tabs share. Without locks a payment of another tab that started
            // in the same instant is not seen: nobody presses in two tabs that fast.
            if (lag) await pass(100, 50);
            const claim = await tab.purchase.claim({ step: "buying", projectId: TEST_KEY, lines: [], code: undefined });
            if (claim != null) await tab.purchase.bought(claim.orderID, undefined);
          }
          if (what === "down") shop.isDown = !shop.isDown;
          // A person needs a moment, and a request can take longer than that.
          await pass(50, 50);
          if (pick() < 0.5) await quiet();
          for (const { news } of tabs.map(({ purchase }) => purchase.view())) reached.set(news ?? "-", (reached.get(news ?? "-") ?? 0) + 1);
          if (shop.problems.length > 0) fail(shop.problems[0]!);
        }

        // Everything answers again, and the time passes.
        shop.isDown = false;
        for (const tab of tabs) tab.come();
        await pass(130_000, 5000);
        if (shop.problems.length > 0) fail(shop.problems[0]!);
        const paid = [...shop.orders.values()].filter(({ status }) => status === "paid").length;
        const isBoughtTwice = shop.requests.some(({ acceptsSecondCharge }) => acceptsSecondCharge);
        if (paid > 1 && !isBoughtTwice) fail(`${paid} payments and no warning`);
        if ((paid > 0) !== (lines().length === 0)) fail(`${paid} payments, and the cart has ${lines().length} lines`);
        const views = tabs.map(({ purchase }) => purchase.view());
        if (views[0]!.isOpen !== views[1]!.isOpen) fail(`the tabs do not agree: ${JSON.stringify(views)}`);
        for (const { news, isOpen } of views) {
          if (isOpen && !["accepted", "unchecked", "bank", "page"].includes(news!)) fail(`the buyer has nothing to press: ${news}`);
        }
        const alive = [...shop.orders].filter(([, { status }]) => status === "open").map(([id]) => id);
        const kept = JSON.stringify(tabs[0]!.order());
        // An order that can still be paid is known to the browser, or was given up after a warning, or another one is paid.
        for (const id of alive) if (!kept.includes(id) && paid === 0) fail(`${id} can be paid and nobody asks about it`);
        for (const tab of tabs) tab.close();
      }
      for (const news of ["confirming", "checking", "accepted", "unchecked", "bank", "page", "warned", "ended", "paid", "failed"]) {
        assert.ok((reached.get(news) ?? 0) > 5, `the sequences reach ${news}: ${JSON.stringify([...reached])}`);
      }
    });
  }
});
