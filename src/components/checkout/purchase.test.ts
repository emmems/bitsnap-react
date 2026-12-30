import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { create } from "@bufbuild/protobuf";
import { setupReactPage, teardownReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import {
  OneClickAuthorizePaymentRequestSchema,
  OneClickAuthorizePaymentResponse_Outcome as Outcome,
  OneClickAuthorizePaymentResponseSchema,
  PaymentAttempt_State as PaymentState,
  Purchase_News as News,
  PurchaseSchema,
  type OneClickAuthorizePaymentRequest,
} from "src/gen/proto/public/v1/public_api_pb";
import { type KeptPurchase, type Purchase, type PurchaseAnswer, type PurchaseNews, type PurchaseView, State } from "./purchase";
import { FakePurchases, newsOf, proto, readRequest, refusal } from "./purchase-testing";
import recorded from "./fixtures/purchase-answers.json";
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

let answerOf: typeof import("./purchase-server.ts").answerOf;
let createPurchase: typeof import("./purchase.ts").createPurchase;
let startWalletSession: typeof import("./wallet-session.ts").startWalletSession;
let newID: typeof import("./order-id.ts").newID;
let pendingOrders: typeof import("./pending-order.ts");
let cart: typeof import("./CartProvider.tsx");
const original = { error: console.error, warn: console.warn };

before(async () => {
  ({ createPurchase } = await import("./purchase.ts"));
  ({ answerOf } = await import("./purchase-server.ts"));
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
  /** What the cart was told of as bought. */
  heard: ({ purchaseId: string } & PurchaseAnswer["settled"][number])[] = [];
  /** What a request accepted and its page did not show. */
  unread: string[][] = [];
  /** Payments that began while another one could be paid, with what the request accepted. */
  second: { id: string; live: string[]; accepted: string[] }[] = [];

  ask = async (purchase: KeptPurchase, about?: string, how?: "end" | "close"): Promise<PurchaseAnswer> => {
    await turn();
    if (this.isDown) throw new Error("down");
    this.looks++;
    if (how != null) this[how](purchase.id, about!);
    return answerOf(create(PurchaseSchema, this.answer(purchase.id, about)));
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
    Object.assign(attempt, { state: State.OPEN, finishUrl: redirectUrl, isCardRefused: at === "page" });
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

/** They ask until they are closed, also while the next test runs. */
const openTabs = new Set<Tab>();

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
  isGone = false;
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
      read: (purchase, about) => alive(shop.ask(purchase, about)),
      end: (purchase, id) => alive(shop.ask(purchase, id, "end")),
      close: (purchase, id) => alive(shop.ask(purchase, id, "close")),
      handOver: cart.handOverCart,
      bought: (purchaseId, order) => {
        shop.heard.push({ purchaseId, ...order });
        cart.takeOrderOut(purchaseId, order);
      },
      listen: (changed, arrived) => {
        this.changed = changed;
        this.arrived = arrived;
        return () => {};
      },
      isVisible: () => this.isVisible,
    });
    this.leave = this.purchase.subscribe(() => (this.drawn = this.purchase.view()));
    browser.tabs.add(this);
    openTabs.add(this);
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
    openTabs.delete(this);
  }
  reload(): Tab {
    this.close();
    return new Tab(this.browser, this.shop);
  }

  openSheet(method: "apple_pay" | "google_pay" = "apple_pay"): WalletSession | undefined {
    const { purchase } = this;
    const items = cart.getCartLines();
    if (purchase.view().isOpen || items.length === 0) return undefined;
    const session = startWalletSession({
      projectID: TEST_KEY, locale: "pl-PL", items, isCart: true, purchase, method,
      quote: {
        asked: { country: "PL", code: cart.storedCoupon.read() }, totalMinor: 4500, currency: "PLN", country: "PL", goods: [], methods: [],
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
    // What the shop makes the order of.
    const order = { orderId, lines: cart.getCartLines(), code: cart.storedCoupon.read() };
    if (request != null) this.purchase.ordered(request.purchaseId, order);
    return request && { ...request, ...order };
  }
  kept = () => JSON.parse(this.seen.get(KEY) ?? "[]") as KeptPurchase[];
  news = () => this.purchase.view().news;
  isOpen = () => this.purchase.view().isOpen;
}

const lines = () => cart.readLocalCartLines().map(({ id }) => id);
/** The buyer changes the cart; what it handed over to a purchase is kept beside it. */
const fill = (products = [MUG]) => {
  const { handed } = JSON.parse(page.win.localStorage.getItem("checkout") ?? "{}") as { handed?: unknown };
  page.win.localStorage.setItem("checkout", JSON.stringify({ products, country: "PL", couponCode: "lato", handed }));
};
const empty = () => cart.replaceLocalCartLines([]);

function world({ lagMs = 0 } = {}) {
  const shop = new Shop();
  globalThis.fetch = shop.receive as typeof fetch;
  const browser = new Browser(lagMs);
  const here = new Tab(browser, shop);
  return { shop, browser, here, there: new Tab(browser, shop) };
}

beforeEach(() => {
  for (const tab of openTabs) tab.close();
  page.win.localStorage.clear();
  fill();
});

const only = <T,>(items: readonly T[]): T => {
  assert.equal(items.length, 1);
  return items[0]!;
};

describe("the shop of these tests", () => {
  it("answers what Bitsnap answers about every pair of payments", () => {
    const kinds = recorded.kinds as { state: string; method: string; age: number; hasPage?: true; isStopAsked?: true; isCardRefused?: true }[];
    const names = { sent: State.UNKNOWN, open: State.OPEN, accepted: State.ACCEPTED, placed: State.PLACED, paid: State.PAID, ended: State.ENDED, refused: State.REFUSED };
    const now = Date.now();
    const wrong: string[] = [];
    for (const [pair, said] of Object.entries(recorded.answers)) {
      const shop = new FakePurchases();
      const attempts = pair.split(" ").map((kind, at) => {
        const { state, method, age, hasPage, isStopAsked = false, isCardRefused } = kinds[Number(kind)]!;
        return {
          id: `at_000${at}`, orderId: `o_${at}`, state: names[state as keyof typeof names], method, at: now - age * 1000,
          finishUrl: hasPage && `https://bank/${at}`, isStopAsked, isCardRefused,
        };
      });
      shop.of("pu_1").push(...attempts);
      const answer = shop.answer("pu_1", attempts.at(-1)!.id);
      const at = (ids: string[]) => ids.map((id) => id.at(-1)).join("");
      const those = (is: (one: (typeof answer.attempts)[number]) => boolean) => at(answer.attempts.filter(is).map(({ id }) => id));
      const can = [answer.isHeld && "held", answer.canCheck && "check", answer.canPayAnotherWay && "another"].filter(Boolean).join(" ");
      const own = [
        News[answer.news], at(answer.aboutAttemptIds), at(answer.acceptAttemptIds), can,
        those(({ finishUrl }) => finishUrl != null), those(({ shortName }) => shortName != null),
        answer.attempts.map(({ state }) => PaymentState[state]).join(" "),
      ].join("|");
      if (own !== said) wrong.push(`${pair}: ${own}, and Bitsnap says ${said}`);
    }
    assert.deepEqual(wrong, []);
    assert.equal(Object.keys(recorded.answers).length, kinds.length * (kinds.length + 1));
  });
});

describe("what the buyer reads and may do", () => {
  type World = ReturnType<typeof world>;
  /** Brings a payment to the state, in `here`. */
  const REACH: Record<string, (w: World) => Promise<unknown>> = {
    sent: async ({ here, shop }) => {
      shop.next = "mute";
      void here.pay();
      await quiet();
    },
    taken: ({ here }) => here.pay(),
    accepted: async ({ here, shop }) => {
      await here.pay();
      only(shop.live()).state = State.ACCEPTED;
      await here.purchase.look();
    },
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
      const { purchaseId, orderId, lines, code } = here.buy()!;
      shop.take(purchaseId, { id: "a_1", orderId, lines, code, method: "page", state: State.OPEN, finishUrl: "https://pay.example/a_1" });
      await here.purchase.look();
    },
  };
  const TABLE: Record<string, { news: PurchaseNews; later?: PurchaseNews; isOpen: boolean }> = {
    sent: { news: "checking", later: "unconfirmed", isOpen: true },
    taken: { news: "confirming", later: "unconfirmed", isOpen: true },
    lost: { news: "checking", later: "unconfirmed", isOpen: true },
    accepted: { news: "accepted", isOpen: true },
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
        const { id } = w.here.kept().find(({ answer }) => answer != null && answer.attempts.length > 0)!;
        only(w.shop.unfinished()).state = end;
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
        assert.ok(["accepted", "unchecked", "unconfirmed", "bank", "page", "warned"].includes(tab.news()!), tab.news());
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

  describe("the way to the bank", () => {
    /** One payment given up in vain, then one that needs the bank, and its answer is on the way. */
    async function secondAtTheBank() {
      const { shop, here } = world();
      shop.canEnd = false;
      shop.next = "bank";
      await here.pay();
      await quiet();
      await here.purchase.payAnotherWay();
      assert.equal(here.news(), "warned");
      const [first] = shop.live();
      const { fetch: send } = globalThis;
      let answer = () => {};
      globalThis.fetch = (async (input: string, init?: RequestInit) => {
        const got = await send(input, init);
        await new Promise<void>((resolve) => (answer = resolve));
        return got;
      }) as typeof fetch;
      const paying = here.pay(here.openSheet());
      await quiet();
      return { shop, here, first: first!, paying, answer: () => answer() };
    }

    it("is open after a warning, while nothing else happened", async () => {
      const { shop, paying, answer } = await secondAtTheBank();
      answer();
      assert.equal(await paying, shop.live().find(({ isStopAsked }) => !isStopAsked)!.finishUrl);
    });

    for (const [name, change] of Object.entries<(first: { state: number }, shop: Shop) => void>({
      "the first payment was charged meanwhile": (first) => (first.state = State.PAID),
      "the first payment waits for the bank meanwhile": (first) => (first.state = State.ACCEPTED),
      "nobody can say what became of the first one": (_, shop) => (shop.isDown = true),
    }))
      it(`is closed when ${name}: the buyer stays and reads it`, async () => {
        const { shop, here, first, paying, answer } = await secondAtTheBank();
        change(first, shop);
        answer();
        assert.equal(await paying, "accepted", "no address");
        await quiet();
        const { news, payments, isOpen } = here.purchase.view();
        assert.equal(news, first.state === State.PAID ? "paidWithOpen" : first.state === State.ACCEPTED ? "accepted" : "bank");
        assert.ok(isOpen || first.state === State.PAID);
        // The way there is on the page only while the payment is the one to be paid.
        assert.equal(payments.some(({ url }) => url != null), news === "bank");
      });

    it("is closed to an answer that took long, when the payment was ended in another tab", async () => {
      const { shop, here } = world();
      shop.next = "bank";
      const { fetch: send } = globalThis;
      let answer = () => {};
      globalThis.fetch = (async (input: string, init?: RequestInit) => {
        const got = await send(input, init);
        await new Promise<void>((resolve) => (answer = resolve));
        return got;
      }) as typeof fetch;
      const paying = here.pay();
      await quiet();
      await pass(6_000);
      Object.assign(shop.live()[0]!, { state: State.ENDED, finishUrl: undefined });
      answer();
      assert.equal(await paying, "accepted", "no address");
      assert.equal(here.news(), "ended");
    });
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

  it("paid while the buyer's question waits for its answer: it is said at once, before the page can be left", async () => {
    const { here, there, shop } = world();
    await REACH.taken!({ here, there, shop } as World);
    await pass(100, 50);
    const { ask } = shop;
    let answer = () => {};
    shop.ask = async (...args) => (await new Promise<void>((resolve) => (answer = resolve)), ask(...args));
    const asking = here.purchase.check();
    shop.ask = ask;
    assert.equal(here.news(), "asking");
    only(shop.live()).state = State.PAID;
    await there.purchase.look();
    await pass(100, 50);
    assert.deepEqual([here.news(), here.isOpen(), lines()], ["paid", false, []]);
    answer();
    await asking;
    assert.equal(here.news(), "paid");
  });

  for (const [name, end, said] of [["ended", State.ENDED, undefined], ["failed", State.REFUSED, undefined], ["paid", State.PAID, "paid"]] as const) {
    it(`why the last press charged nothing, after a payment that ${name}: it takes the place of any end but "paid", and that one is said alone`, async () => {
      const { here, shop } = world();
      await REACH.taken!({ here, shop } as World);
      only(shop.live()).state = end;
      await here.purchase.look();
      here.purchase.say("price");
      if (end === State.PAID) return assert.equal(here.news(), "paid");
      assert.deepEqual([here.news(), here.purchase.view().refusal], [said, said == null ? "price" : undefined]);
    });
  }

  it("an answer to an earlier question that comes last changes nothing", async () => {
    const { here, shop } = world();
    await REACH.taken!({ here, shop } as World);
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

  for (const state of [State.OPEN, State.ACCEPTED, State.UNKNOWN])
    it(`a later question that was read earlier changes nothing either: paid does not go back to ${state}`, async () => {
      const { here, shop } = world();
      await REACH.taken!({ here, shop } as World);
      const { ask } = shop;
      const answers: ((answer: PurchaseAnswer) => void)[] = [];
      shop.ask = () => new Promise((resolve) => answers.push(resolve));
      const [purchase] = JSON.parse(here.browser.data.get(KEY)!) as KeptPurchase[];
      const early = await ask(purchase!);
      const first = here.purchase.look();
      await pass(1000);
      const second = here.purchase.look();
      await quiet();
      assert.equal(answers.length, 2);
      only(shop.live()).state = State.PAID;
      answers[0]!(await ask(purchase!));
      await first;
      assert.deepEqual([here.news(), here.isOpen(), lines()], ["paid", false, []]);
      // The gateway had the money then, and the order was not written as paid yet.
      answers[1]!({ ...early, news: "accepted", isHeld: true, attempts: early.attempts.map((one) => ({ ...one, state })) });
      await second;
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

  it("back after a day: the payment holds nobody up any more, but its warning stays, and it is still found when it was paid", async () => {
    for (const end of [State.PAID, State.OPEN]) {
      fill();
      const { here, there, shop } = world();
      await here.pay();
      for (const tab of [here, there]) tab.close();
      const attempt = only(shop.live());
      await pass(DAY_MS + 60_000, 60 * 60_000);
      attempt.state = end;
      const back = new Tab(here.browser, shop);
      await quiet();
      assert.equal(back.isOpen(), false);
      assert.deepEqual(lines(), end === State.PAID ? [] : ["line"]);
      // An empty cart without a word would look like a lost one.
      assert.equal(back.news(), end === State.PAID ? "paid" : "warned");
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

  it("a cart that is emptied is another purchase, unless the one before is in the way; its order is still asked about", async () => {
    const { here, shop } = world();
    const { purchaseId, orderId, lines: bought, code } = here.buy()!;
    empty();
    here.purchase.emptied();
    // The same mug again, and it was not in that order.
    fill();
    assert.notEqual(here.buy()!.purchaseId, purchaseId);
    shop.take(purchaseId, { id: "a_1", orderId, lines: bought, code, method: "page", state: State.PAID });
    await here.purchase.look();
    assert.deepEqual([here.news(), lines()], ["paid", ["line"]]);
    shop.next = "bank";
    await here.pay(here.openSheet());
    here.purchase.emptied();
    assert.equal(here.news(), "bank");
  });

  it("an order for cash on delivery: it is placed, so its lines go, and both tabs say why", async () => {
    const { here, there, shop } = world();
    const { purchaseId, orderId, lines: bought, code } = here.buy()!;
    await pass(100, 50);
    shop.take(purchaseId, { id: orderId, lines: bought, code, method: "cash_on_delivery", state: State.PLACED });
    here.come();
    await pass(6000);
    here.come();
    await quiet();
    await pass(100, 50);
    assert.deepEqual([lines(), here.news(), there.news(), here.isOpen()], [[], "placed", "placed", false]);
  });

  for (const isPaidAgain of [false, true])
    it(`paid while a newer purchase is at the bank${isPaidAgain ? ", and once more after a warning" : ""}: the next page says it when that is over, and then no more`, async () => {
      const { here, there, shop } = world();
      there.close();
      const { purchaseId } = here.purchase.start("revolut_pay")!;
      empty();
      here.purchase.emptied();
      fill();
      shop.next = "bank";
      await here.pay();
      shop.take(purchaseId, { id: "a_1", orderId: "o_1", lines: [], method: "revolut_pay", state: State.PAID });
      await here.purchase.look();
      assert.equal(here.news(), "bank");
      if (isPaidAgain) {
        shop.canEnd = false;
        await here.purchase.payAnotherWay();
        assert.equal(here.news(), "warned");
        await here.pay(here.openSheet());
        assert.equal(here.news(), "bank");
      }
      here.close();
      for (const one of shop.live()) one.state = State.ENDED;
      const back = new Tab(here.browser, shop);
      await quiet();
      assert.deepEqual([back.news(), back.purchase.view().payments.map(({ id }) => id)], ["paid", ["a_1"]]);
      const later = back.reload();
      await quiet();
      assert.notEqual(later.news(), "paid");
    });

  it("an order that waits beside an open payment, and the next purchase is paid: the newest is said first, and the older one after it", async () => {
    const { here, shop } = world();
    await REACH.warned!({ here, shop } as World);
    const given = only(shop.live());
    const { purchaseId, orderId, lines: bought, code } = here.buy()!;
    shop.take(purchaseId, { id: orderId, orderId, lines: bought, code, method: "bank_transfer", state: State.PLACED }, [given.id]);
    await here.purchase.look();
    assert.equal(here.news(), "placedWithOpen");
    fill();
    shop.next = "accept";
    await here.pay();
    const paid = shop.live().find(({ id }) => id !== given.id)!;
    paid.state = State.PAID;
    await here.purchase.look();
    assert.deepEqual([here.news(), here.purchase.view().payments.map(({ id }) => id)], ["paid", [paid.id]]);
    const back = here.reload();
    await quiet();
    assert.equal(back.news(), "placedWithOpen");
  });

  it("whether the buyer may leave for the bank: a yes that took too long is a no", async () => {
    const { here, shop } = world();
    await REACH.bank!({ here, shop } as World);
    const { id } = only(shop.live());
    const { ask } = shop;
    const may = async (tookMs: number) => {
      shop.ask = (...args) => new Promise((resolve) => setTimeout(() => void ask(...args).then(resolve), tookMs));
      const answer = here.purchase.mayLeave(here.kept()[0]!.id, id);
      await pass(tookMs + 1000);
      return answer;
    };
    assert.deepEqual([await may(1000), await may(6000)], [true, false]);
  });

  it("a payment that was given up, then an order for a transfer, and the payment is charged: both are named, with the way to each", async () => {
    const { here, shop } = world();
    await REACH.warned!({ here, shop } as World);
    const given = only(shop.live());
    const { purchaseId, orderId, lines: bought, code } = here.buy()!;
    const placed = { id: orderId, orderId, lines: bought, code, method: "bank_transfer", state: State.PLACED, finishUrl: "https://shop.example/order" };
    assert.equal(shop.take(purchaseId, placed, [given.id]), undefined);
    await here.purchase.look();
    assert.deepEqual([here.news(), here.isOpen(), lines(), here.purchase.view().canCheck], ["placedWithOpen", false, [], true]);
    given.state = State.PAID;
    await here.purchase.check();
    const { news, payments } = here.purchase.view();
    assert.deepEqual([news, payments.map(({ id, url }) => [id, url])], ["paidAndPlaced", [[given.id, undefined], [orderId, "https://shop.example/order"]]]);
  });

  it("the quantity was changed on the order page: what was paid for leaves the cart, and the rest stays", async () => {
    for (const [paid, left] of [[1, [1]], [3, []]] as const) {
      fill();
      const { here, shop } = world();
      const { purchaseId, orderId, code } = here.buy()!;
      shop.take(purchaseId, { id: "a_1", orderId, lines: [{ id: "mug", quantity: paid }], code, method: "page", state: State.PAID });
      await here.purchase.look();
      assert.deepEqual(cart.readLocalCartLines().map(({ quantity }) => quantity), left);
      page.win.localStorage.clear();
    }
  });

  it("two payments of one provider, and the earlier one is confirmed last: each takes out its own", async () => {
    const { here, shop } = world();
    const take = async (id: string) => {
      const { purchaseId, acceptedAttemptIds } = here.purchase.start("revolut_pay")!;
      assert.equal(shop.take(purchaseId, { id, method: "revolut_pay", state: State.OPEN, lines: cart.getCartLines() }, acceptedAttemptIds), undefined);
      await here.purchase.look();
    };
    await take("r_1");
    await pass(50_000);
    shop.canEnd = false;
    await here.purchase.payAnotherWay();
    cart.appendLocalCartLines([{ id: "cup", quantity: 1 }]);
    await take("r_2");
    shop.attempt("r_1")!.state = State.PAID;
    await here.purchase.look();
    assert.deepEqual(cart.getCartLines(), [{ id: "cup", quantity: 1 }]);
    shop.attempt("r_2")!.state = State.PAID;
    await here.purchase.look();
    assert.deepEqual([cart.getCartLines(), here.news()], [[], "paidTwice"]);
  });

  it("two tabs learn of a payment at the same time: its lines are taken out once", async () => {
    const { here, there, shop } = world({ lagMs: 5000 });
    here.buy();
    const { purchaseId, orderId, lines: bought, code } = here.buy()!;
    await pass(6000);
    shop.take(purchaseId, { id: "a_1", orderId, lines: bought, code, method: "page", state: State.PAID });
    // One more of the same mug since the order.
    cart.appendLocalCartLines([{ id: "mug", quantity: 1 }]);
    await Promise.all([here.purchase.look(), there.purchase.look()]);
    assert.deepEqual(cart.readLocalCartLines().map(({ quantity }) => quantity), [1]);
  });

  it("only InPost's own button goes on with a payment of InPost that is open", async () => {
    const { here, shop } = world();
    const { purchaseId } = here.purchase.start("inpost_pay")!;
    shop.take(purchaseId, { id: "ip_1", method: "inpost_pay", state: State.OPEN, lines: cart.getCartLines() });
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

  it("an order of a version before this one is taken over once", async () => {
    const { shop, browser, here, there } = world();
    for (const tab of [here, there]) tab.close();
    const order = { orderId: "c_old", projectId: TEST_KEY, cartProjectId: TEST_KEY, lines: [{ id: "line", quantity: 2 }], ts: Date.now() };
    page.win.localStorage.setItem(OLD_KEY, JSON.stringify(order));
    const tab = new Tab(browser, shop);
    await quiet();
    assert.deepEqual([tab.isOpen(), tab.news(), page.win.localStorage.getItem(OLD_KEY)], [false, undefined, null]);
    shop.take("c_old", { id: "a_1", orderId: "c_old", method: "page", state: State.PAID, lines: cart.getCartLines() });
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
    "time", "time", "day", "month", "confirm", "confirm all", "wait for the bank", "cancel", "again", "again", "again", "buy", "order page",
    "order page", "down", "empty", "add", "add", "take out", "link",
  ] as const;

  /** The pieces in the cart, one by one: what was bought is known without the code that is tested. */
  type Piece = { id: number; product: string };
  const PRODUCTS = ["mug", "cup"];

  const reached = new Map<string, number>();
  for (const lagMs of [0, 40, 5000]) {
    it(`${SEQUENCES} sequences, and a tab reads what the other one wrote after ${lagMs} ms`, async () => {
      for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) {
        const pick = random(seed * 7919 + lagMs);
        const one = <T,>(items: readonly T[]) => items[Math.floor(pick() * items.length)]!;
        page.win.localStorage.clear();
        cart.replaceLocalCartLines([]);
        const { shop, here, there } = world({ lagMs });
        const tabs = [here, there];
        const orders: NonNullable<ReturnType<Tab["buy"]>>[] = [];
        const log: string[] = [];
        const fail = (why: string): never => assert.fail(`sequence ${seed}: ${why}\n${log.join("\n")}`);

        let pieces: Piece[] = [];
        let made = 0;
        const add = (product: string) => {
          pieces.push({ id: ++made, product });
          cart.appendLocalCartLines([{ id: product, quantity: 1 }]);
        };
        /** The buyer takes out what came last. */
        const takeOut = (product: string) => {
          const last = pieces.findLast((piece) => piece.product === product);
          if (last == null) return;
          pieces = pieces.filter((piece) => piece !== last);
          const line = cart.readLocalCartLines().findLast(({ productID }) => productID === product)!;
          cart.replaceLocalCartLines(
            cart.readLocalCartLines().flatMap(({ id, productID, quantity }) => (id !== line.id ? [{ productId: productID, quantity }] : quantity > 1 ? [{ productId: productID, quantity: quantity - 1 }] : [])),
          );
        };
        /** What was in the cart at the last press that named the purchase: that is for it. */
        const handed = new Map<string, Piece[]>();
        const taken = new Set<string>();
        const link = () => cart.storedCoupon.write("lato");
        for (const tab of tabs) watch(tab);
        function watch(tab: Tab) {
          const { start } = tab.purchase;
          tab.purchase.start = (...args) => {
            const request = start(...args);
            if (request != null) handed.set(request.purchaseId, [...pieces]);
            return request;
          };
        }
        function checkCart() {
          for (const { purchaseId, orderId, lines: bought } of shop.heard) {
            if (taken.has(orderId)) continue;
            taken.add(orderId);
            for (const { id: product, quantity } of bought) {
              const own = (handed.get(purchaseId) ?? []).filter((piece) => piece.product === product && pieces.includes(piece));
              const gone = own.slice(0, quantity);
              pieces = pieces.filter((piece) => !gone.includes(piece));
            }
          }
          const count = (list: { product: string }[]) => PRODUCTS.map((product) => list.filter((piece) => piece.product === product).length).join();
          const inCart = cart.getCartLines().flatMap(({ id, quantity }) => Array.from({ length: quantity }, () => ({ product: id })));
          if (count(inCart) !== count(pieces)) fail(`the cart has ${count(inCart)} and not ${count(pieces)} of ${PRODUCTS.join()}`);
        }

        add("mug");
        add("mug");
        link();
        const pay = (tab: Tab, session: WalletSession | undefined) => {
          if (session != null) void tab.pay(session);
        };
        const paidAt = new Map<string, number>();

        for (let step = 0; step < 18; step++) {
          const at = pick() < 0.5 ? 0 : 1;
          const tab = tabs[at]!;
          // Often the buyer does what the text says.
          const { news: said, canPayAnotherWay } = tab.purchase.view();
          const sensible = said === "warned" ? "again" : canPayAnotherWay ? "other" : "sheet";
          const what = pick() < 0.3 ? sensible : one(ACTIONS);
          shop.next = one(["accept", "accept", "refuse", "bank", "page", "lostBefore", "lostAfter", "late", "mute"]);
          shop.canEnd = pick() < 0.5;
          log.push(`${at} ${what} ${shop.next}${shop.canEnd ? "" : " cannot end"} | ${tabs.map((one) => `${one.news() ?? "-"}${one.isOpen() ? " open" : ""}`).join(" / ")} | ${pieces.map(({ product }) => product).join()}`);
          if (what === "add") add(one(PRODUCTS));
          if (what === "take out") takeOut(one(PRODUCTS));
          if (what === "link") link();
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
          if (what === "reload") watch((tabs[at] = tab.reload()));
          if (what === "hide") tab.come(false);
          if (what === "come") tab.come();
          if (what === "time") await pass(one([2000, 20_000, 60_000]), 2000);
          // Around the day a page takes a payment, and the month the browser asks for.
          if (what === "day" && pick() < 0.4) await pass(DAY_MS + one([-60_000, 60_000]), 6 * 60 * 60_000);
          if (what === "month" && pick() < 0.15) await pass(29 * DAY_MS, 5 * DAY_MS);
          if (what === "confirm" || what === "cancel" || what === "wait for the bank") {
            const open = shop.unfinished().filter(({ state }) => state !== State.UNKNOWN);
            if (open.length > 0) one(open).state = what === "confirm" ? State.PAID : what === "cancel" ? one([State.ENDED, State.REFUSED]) : State.ACCEPTED;
          }
          // The bank confirms everything at once, also what the buyer gave up.
          if (what === "confirm all") for (const each of shop.unfinished()) if (each.state !== State.UNKNOWN) each.state = State.PAID;
          if (what === "buy" && pieces.length > 0) {
            const made = tab.buy();
            // `/buy` asks the server as well.
            if (made != null) orders.push(made);
          }
          if (what === "order page" && orders.length > 0) {
            // The buyer reads the warning there, and accepts it or not. The quantity can be changed there as well.
            const { purchaseId, orderId, lines, code } = one(orders);
            const same = shop.of(purchaseId).find((one) => one.orderId === orderId)?.lines;
            const bought = same ?? lines.map(({ id, quantity }) => ({ id, quantity: pick() < 0.3 ? one([1, quantity + 1]) : quantity }));
            const accepted = pick() < 0.5 ? newsOf(shop.of(purchaseId)).accept.map(({ id }) => id) : [];
            const isLater = pick() < 0.35;
            const how = isLater ? { method: "bank_transfer", state: State.PLACED } : { method: "page", state: State.OPEN, finishUrl: "https://pay.example/a" };
            shop.take(purchaseId, { id: `a_${seed}_${step}`, orderId, lines: bought, code, ...how }, accepted);
          }
          if (what === "down") shop.isDown = !shop.isDown;
          if (what === "empty" && pick() < 0.4) {
            pieces = [];
            cart.replaceLocalCartLines([]);
            // The tab the buyer is in does it (`saveCheckout`).
            tab.purchase.emptied();
          }
          // A person needs a moment, and a request can take longer than that.
          await pass(50, 50);
          if (pick() < 0.5) await quiet();
          checkCart();
          for (const each of shop.all()) if (each.state === State.PAID && !paidAt.has(each.id)) paidAt.set(each.id, step);
          for (const each of tabs) {
            const { news = "-", payments, isOpen, refusal } = each.purchase.view();
            reached.set(news, (reached.get(news) ?? 0) + 1);
            const states = payments.map(({ id }) => shop.attempt(id)?.state);
            if (news === "paid" && !([State.PAID] as unknown[]).includes(states[0])) fail(`"paid" about a payment that is ${states[0]}`);
            // Paid wins later over an end.
            if ((news === "ended" || news === "failed") && ![State.ENDED, State.REFUSED, State.PAID].includes(states[0] as 2)) fail(`"${news}" about a payment that is ${states[0]}`);
            if (news === "ended" && states[0] === State.REFUSED) fail("a refusal is no cancellation");
            if ((news === "paid" || news === "placed") && isOpen) fail("a purchase that is over holds the next one");
            if (refusal != null && news.startsWith("paid") && news === "paid" && refusal === "failed") fail("paid and not paid at once");
          }
          if (shop.unread.length > 0) fail(`a payment accepts what the buyer did not read: ${shop.unread[0]!.join()}`);
          if (pieces.length === 0 && pick() < 0.7) {
            add("mug");
            add("mug");
          }
        }
        for (const { live, accepted, id } of shop.second) {
          const purchase = [...orders, ...shop.requests].find(({ orderId }) => orderId === shop.attempt(id)?.orderId)?.purchaseId ?? "";
          const unread = live.filter((other) => shop.of(purchase).some((one) => one.id === other) && !accepted.includes(other));
          if (unread.length > 0) fail(`${id} began while ${unread.join()} could be paid, without its warning`);
        }

        // Everything answers again, sometimes the bank confirms what is left, and the time passes.
        shop.isDown = false;
        if (pick() < 0.3) for (const each of shop.unfinished()) if (each.state !== State.UNKNOWN) each.state = State.PAID;
        await pass(6000);
        for (const tab of tabs) tab.come();
        await pass(130_000, 5000);
        checkCart();
        const views = tabs.map(({ purchase }) => purchase.view());
        for (const { news = "-" } of views) reached.set(news, (reached.get(news) ?? 0) + 1);
        if (views[0]!.isOpen !== views[1]!.isOpen) fail(`the tabs do not agree: ${JSON.stringify(views)}`);
        for (const { news, isOpen, canCheck, canPayAnotherWay } of views)
          if (isOpen && !canCheck && !canPayAnotherWay) fail(`the buyer has nothing to press: ${news}`);
        // What the browser still knows of is what the shop says, and everything that was paid was taken out.
        for (const { id, answer, sent } of here.isGone ? [] : tabs.flatMap((tab) => tab.kept())) {
          if (sent.length > 0) fail(`nobody was told of ${sent[0]!.id}`);
          const really = shop.of(id).filter(({ state }) => state === State.PAID).map(({ id }) => id).join();
          const known = (answer?.attempts ?? []).filter(({ state }) => state === State.PAID).map(({ id }) => id).join();
          if (really !== known) fail(`paid is ${really}, and the cart knows ${known}`);
        }
        const code = cart.storedCoupon.read();
        log.push(`the code is ${code}`);
        for (const tab of tabs) tab.close();
      }
    });
  }
  it("the sequences reach everything the buyer can read", () => {
    for (const news of ["confirming", "checking", "accepted", "unconfirmed", "unchecked", "bank", "page", "warned", "ended", "paid", "failed", "paidWithOpen", "paidTwice", "placed", "placedWithOpen"])
      assert.ok((reached.get(news) ?? 0) > 2, `${news}: ${JSON.stringify([...reached])}`);
  });
});
