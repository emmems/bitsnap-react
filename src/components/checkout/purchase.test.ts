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
import { type KeptPurchase, LATE_MS, type Purchase, type PurchaseAnswer, type PurchaseView, State } from "./purchase";
import { type FakeAttempt, FakePurchases, newsOf, proto, readRequest, refusal } from "./purchase-testing";
import { CART_PAID_EVENT } from "./link-coupon";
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
  heard: PurchaseAnswer["settled"] = [];
  /** The orders of `/buy`: the server keeps with each what its request called the goods. */
  made = new Map<string, string>();
  take(purchaseID: string, attempt: Parameters<FakePurchases["take"]>[1], accepted?: readonly string[]) {
    return super.take(purchaseID, { handOverId: this.made.get(attempt.orderId ?? attempt.id), ...attempt }, accepted);
  }
  /** What a request accepted and its page did not show. */
  unread: string[][] = [];
  /** Payments that began while another one could be paid, with what the request accepted. */
  second: { id: string; live: string[]; young: string[]; accepted: string[] }[] = [];
  /** Nobody can have read yet of what began in the last seconds. */
  young = () => this.live().filter(({ at }) => Date.now() - at < LATE_MS).map(({ id }) => id);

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
    const young = this.young();
    const reason = this.takeRequest(request);
    if (reason != null) return refusal("failed_precondition", reason);
    if (live.length > 0) this.second.push({ id: orderId, live, young, accepted: request.acceptedAttemptIds });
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
  hasFocus = true;
  sessions: WalletSession[] = [];
  /** What the buyer has in front of them. */
  private drawn?: PurchaseView;
  private changed = () => {};
  private arrived = () => {};
  private leave: () => void;
  get isDrawn() {
    return this.stopDrawing != null;
  }
  /** The drawer is open, so what the purchase says is on the screen. */
  private stopDrawing: (() => void) | undefined;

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
      bought: (order) => {
        shop.heard.push(order);
        cart.takeOrderOut(order);
      },
      listen: (changed, arrived) => {
        this.changed = changed;
        this.arrived = arrived;
        return () => {};
      },
      isVisible: () => this.isVisible,
      hasFocus: () => this.hasFocus,
    });
    this.leave = this.purchase.subscribe(() => (this.drawn = this.purchase.view()));
    this.openDrawer();
    browser.tabs.add(this);
    openTabs.add(this);
    const { start } = this.purchase;
    this.purchase.start = (...args) => {
      const read = this.drawn!.blocks.flatMap(({ payments }) => payments.map(({ id }) => id));
      const started = start(...args);
      const { acceptedAttemptIds = [] } = started?.request ?? {};
      if (acceptedAttemptIds.some((id) => !read.includes(id))) shop.unread.push(acceptedAttemptIds);
      return started;
    };
  }
  openDrawer() {
    this.stopDrawing ??= this.purchase.draw();
  }
  closeDrawer() {
    this.stopDrawing?.();
    this.stopDrawing = undefined;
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
    const started = this.purchase.start();
    if (started == null) return undefined;
    // What the shop makes the order of.
    const order = { orderId, lines: cart.getCartLines(), code: cart.storedCoupon.read(), handOverId: started.request.handOverId };
    this.shop.made.set(orderId, order.handOverId);
    this.purchase.ordered(started.request.purchaseId, order);
    return { ...started.request, ...order };
  }
  kept = () => JSON.parse(this.seen.get(KEY) ?? "[]") as KeptPurchase[];
  /** The words of each purchase, the newest first. */
  news = () => this.purchase.view().blocks.map(({ news }) => news.join(" ")).join(" | ");
  payments = () => this.purchase.view().blocks.flatMap(({ payments }) => payments);
  isOpen = () => this.purchase.view().isOpen;
}

/** Every cart names its lines anew, and an order takes only those that were given to it. */
const lines = () => cart.readLocalCartLines().map(({ id }) => id.replace(/_.*/, ""));
/** Another cart, as an older version writes it. */
const fill = (products = [{ ...MUG, id: `line_${Math.random()}` }]) =>
  page.win.localStorage.setItem("checkout", JSON.stringify({ products, country: "PL", couponCode: "lato" }));
const empty = () => cart.replaceLocalCartLines([]);

function world({ lagMs = 0 } = {}) {
  const shop = new Shop();
  globalThis.fetch = shop.receive as typeof fetch;
  const browser = new Browser(lagMs);
  const here = new Tab(browser, shop);
  return { shop, browser, here, there: new Tab(browser, shop) };
}

/** Nobody has a tab open, and one cart is filled. */
const anew = () => {
  for (const tab of openTabs) tab.close();
  page.win.localStorage.clear();
  fill();
};
beforeEach(anew);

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
      const own = [
        answer.news.map((word) => News[word]).join(" "), at(answer.aboutAttemptIds), at(answer.acceptAttemptIds),
        answer.isHeld ? "held" : "", at(answer.checkAttemptIds), at(answer.endAttemptIds),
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
  const TABLE: Record<string, { news: string; later?: string; isOpen: boolean }> = {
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
      assert.deepEqual([w.there.news() !== "", w.shop.live().map(({ id }) => id)], [true, before]);
      if (isOpen) {
        assert.deepEqual([w.here.openSheet(), w.here.buy()], [undefined, undefined]);
        return;
      }
      assert.equal(await w.here.pay(w.here.openSheet()), "accepted");
      const { id, live, accepted } = only(w.shop.second);
      assert.deepEqual([id, live, accepted], [w.shop.requests.at(-1)!.orderId, before, before]);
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
        assert.equal(w.there.news(), "");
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
        assert.ok(["accepted", "unchecked", "unconfirmed", "bank", "page", "warned"].includes(tab.news()), tab.news());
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
      assert.deepEqual([back.news(), back.isOpen(), only(back.payments()).url], [how, true, url]);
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
    assert.deepEqual([there.purchase.view().refusal, there.news(), there.payments().length], ["price", "warned", 1]);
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
        assert.equal(here.news(), first.state === State.PAID ? "paid mayPass" : first.state === State.ACCEPTED ? "accepted mayPass" : "bank warned");
        assert.ok(here.isOpen() || first.state === State.PAID);
        // The way there is on the page only while the payment is the one to be paid.
        assert.equal(here.payments().some(({ url }) => url != null), here.news() === "bank warned");
      });

    it("is closed when a provider says meanwhile that the purchase is paid, and the shop does not answer", async () => {
      const { shop, here } = world();
      const { purchaseId } = here.purchase.start()!.request;
      shop.isDown = true;
      assert.equal(await here.purchase.mayLeave(purchaseId, "a_1", true), true);
      here.purchase.confirmed(purchaseId, "revolut_pay", { orderId: "r_1" });
      assert.equal(await here.purchase.mayLeave(purchaseId, "a_1", true), false);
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

  describe("the button that goes on with a payment (B155)", () => {
    /** At the bank and back: the button is there. Then something happens that this page has not heard of. */
    async function back() {
      const { shop, here, there } = world();
      shop.next = "bank";
      await here.pay();
      await pass(10_000);
      const { id, payments } = only(here.purchase.view().blocks);
      const { id: attemptID, url } = only(payments);
      assert.ok(url != null);
      return { shop, here, there, url, finish: () => here.purchase.finish(id, attemptID), attempt: shop.attempt(attemptID)! };
    }

    it("is not there beside a payment that its provider calls paid, before the shop knows", async () => {
      const { here } = await back();
      here.purchase.confirmed(here.purchase.id(), "revolut_pay", { orderId: "r_1" });
      assert.deepEqual([here.news(), here.payments().map(({ url }) => url)], ["paid mayPass", [undefined, undefined]]);
    });

    it("asks about the very payment that is pressed, also when another one is newer", async () => {
      const { shop, here, finish, attempt } = await back();
      const { ask } = shop;
      const about: unknown[] = [];
      shop.of(here.purchase.id()).unshift({ ...attempt, id: "a_2", orderId: "o_2", finishUrl: undefined });
      await here.purchase.look();
      shop.ask = (one, id, how) => (about.push(id), ask(one, id, how));
      await finish();
      assert.deepEqual(about, [attempt.id]);
    });

    it("leads to the bank while it is the payment to be paid", async () => {
      const { finish, url } = await back();
      assert.equal(await finish(), url);
    });

    for (const [name, change, news] of [
      ["was paid", (attempt) => (attempt.state = State.PAID), "paid"],
      ["was accepted", (attempt) => (attempt.state = State.ACCEPTED), "accepted"],
      ["was ended", (attempt) => (attempt.state = State.ENDED), "ended"],
      ["was left for another way", (attempt) => (attempt.isStopAsked = true), "warned"],
    ] as [string, (attempt: FakeAttempt) => void, string][])
      it(`the payment ${name} meanwhile: the buyer stays, and reads it at once`, async () => {
        const { here, finish, attempt } = await back();
        change(attempt);
        assert.equal(await finish(), undefined);
        assert.deepEqual([here.news(), here.payments().some(({ url }) => url != null)], [news, false]);
      });

    it("another payment was started beside it, and both can be charged: only the newer one can be finished", async () => {
      const { shop, there, here, finish, attempt } = await back();
      shop.canEnd = false;
      await there.purchase.payAnotherWay();
      shop.next = "bank";
      assert.match(await there.pay(there.openSheet()), /^https:/);
      assert.equal(await finish(), undefined, "the one that was left");
      assert.equal(here.news(), "bank warned");
      assert.deepEqual(here.payments().filter(({ url }) => url != null).map(({ id }) => id === attempt.id), [false]);
    });

    it("no answer, or one that took long while the buyer went on in another window: they stay, and the button stays", async () => {
      const { shop, here, finish, url } = await back();
      shop.isDown = true;
      assert.equal(await finish(), undefined);
      assert.equal(here.news(), "bank");
      shop.isDown = false;
      const { ask } = shop;
      shop.ask = (...args) => new Promise((resolve, reject) => setTimeout(() => void ask(...args).then(resolve, reject), LATE_MS + 1000));
      for (const hasFocus of [false, true]) {
        here.hasFocus = hasFocus;
        const answer = finish();
        await pass(LATE_MS + 2000);
        assert.equal(await answer, hasFocus ? url : undefined, "who still waits here goes on");
      }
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
    assert.deepEqual([there.news(), there.isOpen(), there.purchase.readNow(), there.purchase.isHeldFor("google_pay")], ["asking", true, [], true]);
    assert.deepEqual([there.openSheet(), there.buy()], [undefined, undefined]);
    answer();
    await asking;
    assert.deepEqual([there.news(), there.isOpen(), there.purchase.readNow().length], ["warned", false, 1]);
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
    assert.deepEqual([here.news(), lines()], ["paid", []]);
    answer();
    await asking;
    assert.deepEqual([here.news(), here.isOpen()], ["paid", false]);
  });

  for (const [name, end] of [["ended", State.ENDED], ["failed", State.REFUSED]] as const) {
    it(`why the last press charged nothing, after a payment that ${name}: it takes the place of that end`, async () => {
      const { here, shop } = world();
      await REACH.taken!({ here, shop } as World);
      only(shop.live()).state = end;
      await here.purchase.look();
      here.purchase.say("price");
      assert.deepEqual([here.news(), here.purchase.view().refusal], ["", "price"]);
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

  it("the server numbers its answers: the newer one counts, whatever it says and whichever was asked for first (B154)", async () => {
    // Every pair of states, the second one after the first, in both orders of arrival.
    const states = [State.ACCEPTED, State.OPEN, State.ENDED, State.REFUSED, State.PLACED, State.PAID];
    for (const first of states)
      for (const second of states)
        for (const isLate of [false, true]) {
          // Money that is there stays, so nothing comes after it.
          if (first === second || first === State.PAID) continue;
          anew();
          const { here, shop } = world();
          await REACH.taken!({ here, shop } as World);
          const given = only(shop.live());
          const [kept] = here.kept();
          const { ask } = shop;
          given.state = first;
          const early = await ask(kept!);
          given.state = second;
          const late = await ask(kept!);
          assert.ok(late.revision! > early.revision!);
          const answers = isLate ? [late, early] : [early, late];
          const last = answers.at(-1)!;
          shop.ask = async () => answers.shift() ?? last;
          for (let i = 0; i < 2; i++) {
            await pass(1000);
            await here.purchase.look(true);
          }
          const { answer } = here.kept().find(({ id }) => id === kept!.id)!;
          assert.equal(only(answer!.attempts).state, second, `${first}, then ${second}`);
        }
  });

  it("an older server answers last, without a number: its later answer counts", async () => {
    const { here, shop } = world();
    await REACH.taken!({ here, shop } as World);
    await here.purchase.look();
    const { ask } = shop;
    shop.ask = async (...args) => ({ ...(await ask(...args)), revision: undefined });
    only(shop.live()).state = State.ENDED;
    await pass(1000);
    await here.purchase.look();
    assert.equal(here.news(), "ended");
  });

  it("an answer to an earlier question comes last, after the payment was ended: it does not open it again", async () => {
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
    only(shop.live()).state = State.ENDED;
    await pass(1000);
    await here.purchase.look();
    answer();
    await asking;
    assert.deepEqual([here.news(), here.isOpen()], ["ended", false]);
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
      answers[1]!({ ...early, news: ["accepted"], isHeld: true, attempts: early.attempts.map((one) => ({ ...one, state })) });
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
    assert.equal(here.news(), "paid mayPass");
    here.close();
    await pass(DAY_MS + 60_000, DAY_MS);
    const back = new Tab(here.browser, shop);
    await quiet();
    assert.equal(back.news(), "paid mayPass", "nobody has said that it was not charged");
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
        assert.deepEqual([tab.news(), tab.isOpen(), tab.payments().map(({ id, state, url }) => [id, state, url])], ["paid mayPass", false, [[paid.id, State.PAID, undefined], [left.id, State.OPEN, undefined]]]);
      }
      assert.deepEqual(lines(), []);
      // The buyer goes on shopping, and the next cart is another purchase.
      fill([{ ...MUG, id: "next" }]);
      assert.equal(here.buy()!.acceptedAttemptIds.length, 0);
      left.state = State.PAID;
      await pass(65_000, 5000);
      assert.deepEqual([here.news(), here.payments().length, lines()], ["paidTwice", 2, ["next"]]);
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

  it("a cart that is emptied is another purchase; what became of the one before is still told of", async () => {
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
  });

  for (const [state, holds] of Object.entries({ taken: true, bank: true, warned: false, accepted: false }))
    it(`${state}, and the cart is emptied: it is still told of, also after a reload, and the next purchase ${holds ? "waits for the buyer" : "starts"} (B145)`, async () => {
      const w = world();
      await REACH[state]!(w);
      const [{ id }] = w.here.kept();
      empty();
      w.here.purchase.emptied();
      await pass(50_000, 5000);
      const back = w.here.reload();
      await quiet();
      const said = { taken: "unconfirmed", bank: "bank", warned: "warned", accepted: "accepted" }[state];
      assert.deepEqual([back.news(), back.isOpen()], [said, holds]);
      fill();
      w.shop.canEnd = false;
      if (holds) {
        assert.equal(back.buy(), undefined);
        await back.purchase.payAnotherWay();
        assert.deepEqual([back.news(), back.isOpen()], ["warned", false]);
      }
      w.shop.next = "accept";
      assert.equal(await back.pay(back.openSheet()), "accepted");
      const { purchaseId, acceptedAttemptIds } = w.shop.requests.at(-1)!;
      assert.deepEqual([purchaseId === id, acceptedAttemptIds], [false, []]);
      // The one that was given up is charged all the same.
      w.shop.of(id)[0]!.state = State.PAID;
      await back.purchase.look();
      assert.deepEqual([back.news(), lines()], ["confirming | paid", ["line"]]);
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

  it("the purchase before is charged once more while the next one is at the bank: both are told of, until the buyer had each on the screen (B152)", async () => {
    const { here, there, shop } = world();
    there.close();
    await REACH.warned!({ here, shop } as World);
    const given = only(shop.live());
    shop.next = "accept";
    await here.pay(here.openSheet());
    const chosen = shop.live().find((one) => one !== given)!;
    chosen.state = State.PAID;
    await here.purchase.look();
    assert.equal(here.news(), "paid mayPass");
    fill();
    shop.next = "bank";
    await here.pay(here.openSheet());
    assert.equal(here.news(), "bank | paid mayPass");
    here.closeDrawer();
    given.state = State.PAID;
    await here.purchase.look();
    const back = here.reload();
    await quiet();
    assert.equal(back.news(), "bank | paidTwice");
    // It stays until the next purchase, and that one does not take the news of it away before it was read.
    for (const one of shop.live()) one.state = State.ENDED;
    await back.purchase.look();
    assert.equal(back.news(), "ended | paidTwice");
    back.buy();
    assert.equal(back.news(), "");
  });

  it("paid while no page shows it: it is said on the next one, and then no more", async () => {
    const { here, there, shop } = world();
    there.close();
    await here.pay();
    here.closeDrawer();
    only(shop.live()).state = State.PAID;
    await here.purchase.look();
    const back = here.reload();
    await quiet();
    assert.equal(back.news(), "paid");
    const later = back.reload();
    await quiet();
    assert.equal(later.news(), "");
  });

  it("a placed order that is paid later is news again, and one that the shop canceled is none", async () => {
    for (const [end, said] of [[State.PAID, "paid"], [State.ENDED, ""]] as const) {
      fill();
      const { here, shop } = world();
      const { purchaseId, orderId, lines: bought } = here.buy()!;
      shop.take(purchaseId, { id: orderId, lines: bought, method: "bank_transfer", state: State.PLACED });
      await here.purchase.look();
      assert.equal(here.news(), "placed");
      const back = here.reload();
      await quiet();
      assert.equal(back.news(), "");
      shop.attempt(orderId)!.state = end;
      await back.purchase.look();
      assert.equal(back.news(), said);
    }
  });

  it("a refusal that comes when another payment of the purchase is confirmed says nothing (B146)", async () => {
    const { here, shop } = world();
    await REACH.warned!({ here, shop } as World);
    const given = only(shop.live());
    const [{ id }] = here.kept();
    given.state = State.PAID;
    await here.purchase.look();
    here.purchase.drop(id, "c_late", "failed");
    here.purchase.say("failed", id);
    assert.deepEqual([here.news(), here.purchase.view().refusal], ["paid", undefined]);
  });

  describe("the provider of a button says that it is paid", () => {
    const start = (here: Tab, shop: Shop) => {
      const { purchaseId, handOverId } = here.purchase.start("revolut_pay")!.request;
      shop.take(purchaseId, { id: "a_1", orderId: "r_1", method: "revolut_pay", state: State.OPEN, lines: cart.getCartLines(), code: "lato", handOverId });
      return purchaseId;
    };
    const confirm = (here: Tab, purchaseID: string, orderId?: string) => here.purchase.confirmed(purchaseID, "revolut_pay", { lines: cart.getCartLines(), ...(orderId != null ? { orderId } : {}) });

    for (const orderId of ["r_1", undefined])
      it(`and the server cannot be asked${orderId == null ? ", nor is the order known" : ""}: it is said, nothing else starts, and the cart waits for the server's word (B148)`, async () => {
        const { here, shop } = world();
        const id = start(here, shop);
        shop.isDown = true;
        await here.purchase.look();
        confirm(here, id, orderId);
        assert.deepEqual([here.news(), here.isOpen(), here.buy(), lines()], ["paid", true, undefined, ["line"]]);
        await pass(120_000, 5000);
        assert.deepEqual([here.news(), lines()], ["paid", ["line"]]);
        shop.isDown = false;
        only(shop.live()).state = State.PAID;
        await pass(61_000, 5000);
        assert.deepEqual([here.news(), here.isOpen(), lines(), only(shop.heard.slice(-1)).code], ["paid", false, [], "lato"]);
      });

    it("beside what the server told before: nothing of that is lost", async () => {
      const { here, shop } = world();
      const id = start(here, shop);
      shop.canEnd = false;
      await pass(60_000, 5000);
      await here.purchase.payAnotherWay();
      const { acceptedAttemptIds } = here.purchase.start("inpost_pay")!.request;
      shop.take(id, { id: "a_2", orderId: "i_1", method: "inpost_pay", state: State.OPEN }, acceptedAttemptIds);
      await here.purchase.look();
      shop.isDown = true;
      here.purchase.confirmed(id, "inpost_pay", {});
      assert.deepEqual([here.news(), here.payments().map(({ method, state }) => [method, state])], [
        "paid mayPass", [["inpost_pay", State.PAID], ["revolut_pay", State.OPEN]],
      ]);
    });

    it("beside one that is paid, and the next purchase begins: the server is asked until it tells of both", async () => {
      const { here, shop } = world();
      const id = start(here, shop);
      shop.canEnd = false;
      await pass(60_000, 5000);
      await here.purchase.payAnotherWay();
      const { acceptedAttemptIds } = here.purchase.start("inpost_pay")!.request;
      shop.take(id, { id: "a_2", orderId: "i_1", method: "inpost_pay", state: State.OPEN }, acceptedAttemptIds);
      shop.live().find(({ method }) => method === "revolut_pay")!.state = State.PAID;
      await here.purchase.look();
      assert.equal(here.news(), "paid mayPass");
      shop.isDown = true;
      here.purchase.confirmed(id, "inpost_pay", { orderId: "i_1" });
      assert.equal(here.news(), "paidTwice");
      cart.appendLocalCartLines([{ id: "cup", quantity: 1 }]);
      assert.ok(here.purchase.start("page"));
      shop.isDown = false;
      shop.attempt("a_2")!.state = State.PAID;
      await pass(61_000, 5000);
      assert.ok(shop.heard.some(({ orderId }) => orderId === "i_1"));
      assert.deepEqual(here.kept().flatMap(({ sent }) => sent), []);
    });

    /** The order that InPost's app made from this press, and what was in it in the end. */
    const app = (shop: Shop, request: { purchaseId: string; handOverId: string }, id: string, quantity: number, state: number = State.PAID, accepted?: string[]) =>
      shop.take(request.purchaseId, { id: `a_${id}`, orderId: id, method: "inpost_pay", state, lines: [{ id: "mug", quantity }], handOverId: request.handOverId }, accepted);

    for (const [method, why] of [[undefined, "payment-open"], [undefined, "price-changed"], [undefined, "internal-error"], ["inpost_pay", "price-changed"]] as const)
      it(`the number was changed in its app, and another press (${method ?? "the cart"}) was refused (${why}): what the buyer added since stays`, async () => {
        const { here, shop } = world();
        cart.replaceLocalCartLines([{ productId: "mug", quantity: 1 }]);
        const { request } = here.purchase.start("inpost_pay")!;
        cart.appendLocalCartLines([{ id: "mug", quantity: 1 }]);
        await pass(3000);
        assert.ok(here.purchase.start(method));
        app(shop, request, "i_1", 2);
        await here.purchase.refused(why);
        await here.purchase.look();
        assert.deepEqual(cart.getCartLines(), [{ id: "mug", quantity: 1 }]);
      });

    it("a press is refused because of a payment that is gone by the time it is asked about: the buyer reads that they can pay again", async () => {
      const { here, shop } = world();
      const refused = async () => {
        assert.ok(here.purchase.start());
        await here.purchase.refused("payment-open");
        return [here.purchase.view().refusal, here.news()];
      };
      assert.deepEqual(await refused(), ["failed", ""]);
      // The shop does not say what the payment is: this press charged nothing all the same.
      shop.isDown = true;
      assert.deepEqual(await refused(), ["failed", ""]);
      // As soon as it is known, the buyer reads of it instead.
      shop.isDown = false;
      shop.take(here.purchase.id(), { id: "a_1", orderId: "o_1", method: "apple_pay", state: State.OPEN });
      assert.deepEqual(await refused(), [undefined, "confirming"]);
      shop.live()[0]!.isStopAsked = true;
      await here.purchase.look(true);
      assert.deepEqual(await refused(), [undefined, "warned"]);
    });

    it("the number of a line is lowered and raised again: the order takes no more than what stayed in the cart", async () => {
      const { here, shop } = world();
      cart.replaceLocalCartLines([{ productId: "mug", quantity: 2 }]);
      const order = here.buy()!;
      for (const quantity of [1, 3]) cart.replaceLocalCartLines([{ productId: "mug", quantity }]);
      shop.take(order.purchaseId, { id: "a_1", orderId: order.orderId, lines: order.lines, method: "page", state: State.PAID });
      await here.purchase.look();
      assert.deepEqual(cart.getCartLines(), [{ id: "mug", quantity: 2 }]);
    });

    it("two orders were made for the same piece: it leaves the cart once, and what was added to the line stays", async () => {
      const { here, shop } = world();
      cart.replaceLocalCartLines([{ productId: "mug", quantity: 1 }]);
      const [first, second] = [here.buy()!, here.buy()!];
      cart.replaceLocalCartLines([{ productId: "mug", quantity: 3 }]);
      // Both can still be charged.
      for (const { purchaseId, orderId, lines, handOverId } of [first, second])
        shop.of(purchaseId).unshift({ id: `a_${orderId}`, orderId, lines, handOverId, method: "page", state: State.ACCEPTED, isStopAsked: false, at: Date.now() });
      await here.purchase.look(true);
      for (const { orderId } of [first, second]) {
        shop.attempt(`a_${orderId}`)!.state = State.PAID;
        await here.purchase.look(true);
        assert.deepEqual(cart.getCartLines(), [{ id: "mug", quantity: 2 }], "the two added since");
      }
    });

    it("the cart is changed in the app after another press: the change is of the order of its button", async () => {
      const { here, shop } = world();
      cart.replaceLocalCartLines([{ productId: "mug", quantity: 1 }]);
      const { request } = here.purchase.start("inpost_pay")!;
      here.buy();
      cart.appendLocalCartLines([{ id: "cup", quantity: 1 }]);
      here.purchase.changed();
      cart.appendLocalCartLines([{ id: "spoon", quantity: 1 }]);
      shop.take(request.purchaseId, { id: "a_1", orderId: "i_1", method: "inpost_pay", state: State.PAID, lines: [{ id: "mug", quantity: 1 }, { id: "cup", quantity: 1 }], handOverId: request.handOverId });
      await here.purchase.look();
      assert.deepEqual(cart.getCartLines(), [{ id: "spoon", quantity: 1 }]);
    });

    for (const isTold of [true, false])
      it(`InPost's button is pressed again after the app made the first order, which this tab ${isTold ? "knows" : "has not heard of"}: each has its own pieces (B158)`, async () => {
        const { here, shop } = world();
        cart.replaceLocalCartLines([{ productId: "mug", quantity: 3 }]);
        const first = here.purchase.start("inpost_pay")!.request;
        cart.replaceLocalCartLines([{ productId: "mug", quantity: 1 }]);
        await pass(60_000, 5000);
        // The app changed the number to exactly what the next press hands over.
        app(shop, first, "i_1", 2, State.OPEN);
        if (isTold) await here.purchase.look(true);
        cart.appendLocalCartLines([{ id: "mug", quantity: 1 }]);
        const again = here.purchase.start("inpost_pay")!;
        assert.equal(again.isAgain, isTold);
        assert.notEqual(again.request.handOverId, first.handOverId);
        only(shop.live()).state = State.PAID;
        await here.purchase.look(true);
        assert.deepEqual(cart.getCartLines(), [{ id: "mug", quantity: 1 }], "the mug of the second press");
      });

    it("the shop did not say whether it made an order: when it did, what was bought leaves the cart", async () => {
      const { here, shop } = world();
      cart.replaceLocalCartLines([{ productId: "mug", quantity: 1 }]);
      here.buy();
      const { request } = here.purchase.start()!;
      shop.take(request.purchaseId, { id: "a_1", orderId: "o_1", method: "page", state: State.PAID, lines: [{ id: "mug", quantity: 1 }], handOverId: request.handOverId });
      await here.purchase.refused("internal-error");
      await here.purchase.look();
      assert.deepEqual(cart.getCartLines(), []);
    });

    it("and does not say which one of two: the server tells it, and nothing is left to ask about", async () => {
      const { here, shop } = world();
      const id = start(here, shop);
      shop.canEnd = false;
      await pass(60_000, 5000);
      await here.purchase.payAnotherWay();
      const { acceptedAttemptIds } = here.purchase.start("revolut_pay")!.request;
      shop.take(id, { id: "a_2", orderId: "r_2", method: "revolut_pay", state: State.OPEN }, acceptedAttemptIds);
      await here.purchase.look();
      confirm(here, id);
      shop.attempt("a_1")!.state = State.PAID;
      await here.purchase.look();
      assert.deepEqual([here.news(), here.payments().map(({ id, state }) => [id, state]), here.kept()[0]!.sent], ["paid mayPass", [["a_1", State.PAID], ["a_2", State.OPEN]], []]);
    });

    it("of a payment that this browser did not start: the server is asked about it", async () => {
      const { here, shop } = world();
      const id = here.purchase.id();
      confirm(here, id, "r_1");
      shop.take(id, { id: "a_1", orderId: "r_1", method: "revolut_pay", state: State.PAID, lines: cart.getCartLines() });
      await here.purchase.look();
      // No press of this browser gave it anything.
      assert.deepEqual([here.news(), lines()], ["paid", ["line"]]);
    });

    it("and the server knows it already: nothing changes", async () => {
      const { here, shop } = world();
      const id = start(here, shop);
      only(shop.live()).state = State.PAID;
      await here.purchase.look();
      for (const orderId of ["r_1", undefined]) {
        confirm(here, id, orderId);
        assert.deepEqual([here.news(), here.isOpen(), here.payments().length, here.kept()[0]!.sent], ["paid", false, 1, []]);
      }
    });
  });

  it("each order takes out what the cart handed over to it, whatever was handed over later (B147)", async () => {
    const { here, shop } = world();
    const first = here.buy()!;
    cart.replaceLocalCartLines([{ productId: "mug", quantity: 1 }]);
    // The cart gets another one: it is not in the first order.
    cart.appendLocalCartLines([{ id: "mug", quantity: 1 }]);
    here.buy();
    shop.take(first.purchaseId, { id: "a_1", orderId: first.orderId, lines: first.lines, method: "page", state: State.PAID });
    await here.purchase.look();
    assert.deepEqual(cart.getCartLines(), [{ id: "mug", quantity: 1 }]);
  });

  it("the answer that names an order is lost: the server says which hand-over it was, and each order takes its own", async () => {
    const { here, shop } = world();
    // The same lines twice, and the cart was made anew in between.
    const first = here.purchase.start()!.request;
    cart.replaceLocalCartLines([]);
    cart.appendLocalCartLines([{ id: "mug", quantity: 2 }]);
    const second = here.purchase.start()!.request;
    const mugs = { lines: [{ id: "mug", quantity: 2 }], method: "page", state: State.OPEN };
    shop.take(first.purchaseId, { ...mugs, id: "a_1", orderId: "o_1", isStopAsked: true, handOverId: first.handOverId });
    shop.take(first.purchaseId, { ...mugs, id: "a_2", orderId: "o_2", handOverId: second.handOverId }, ["a_1"]);
    shop.attempt("a_1")!.state = State.PAID;
    await here.purchase.look(true);
    assert.deepEqual(cart.getCartLines(), [{ id: "mug", quantity: 2 }], "these were put in after that order");
    shop.attempt("a_2")!.state = State.PAID;
    await here.purchase.look(true);
    assert.deepEqual(cart.getCartLines(), []);
  });

  it("an order without a hand-over that this browser knows takes nothing", async () => {
    const { here, shop } = world();
    const { purchaseId } = here.purchase.start()!.request;
    shop.take(purchaseId, { id: "a_1", orderId: "o_1", lines: cart.getCartLines(), method: "page", state: State.PAID });
    await here.purchase.look();
    assert.deepEqual([here.news(), cart.getCartLines()], ["paid", [{ id: "mug", quantity: 2 }]]);
  });

  describe("a tab with an older version (1.61) writes the cart as it knows it (B159)", () => {
    /** It keeps the fields that it knows, and each line that is put in has a new name. */
    const old = (change: (products: { id: string; productID: string; quantity: number }[]) => object[]) => {
      const { products, country, couponCode } = JSON.parse(page.win.localStorage.getItem("checkout")!);
      page.win.localStorage.setItem("checkout", JSON.stringify({ products: change(products), country, couponCode }));
    };
    const mug = (quantity: number) => ({ id: Math.random().toString(36), productID: "mug", quantity });

    it("it changes nothing of the lines: the order still takes its own", async () => {
      const { here, shop } = world();
      const { purchaseId, ...order } = here.buy()!;
      old((products) => products);
      shop.take(purchaseId, { ...order, id: "a_1", method: "page", state: State.PAID });
      await here.purchase.look();
      assert.deepEqual(cart.getCartLines(), []);
    });

    it("it empties the cart and puts the same in again before the order is paid: these stay", async () => {
      const { here, shop } = world();
      const { purchaseId, ...order } = here.buy()!;
      old(() => []);
      old(() => [mug(2)]);
      shop.take(purchaseId, { ...order, id: "a_1", method: "page", state: State.PAID });
      await here.purchase.look();
      assert.deepEqual(cart.getCartLines(), [{ id: "mug", quantity: 2 }]);
    });

    it("the order was taken out, it writes the cart anew, and the answer comes once more: nothing is taken twice", async () => {
      const { here, there, shop } = world();
      const { purchaseId, ...order } = here.buy()!;
      shop.take(purchaseId, { ...order, id: "a_1", method: "page", state: State.PAID });
      await here.purchase.look();
      assert.deepEqual(cart.getCartLines(), []);
      old(() => [mug(2)]);
      await there.purchase.look();
      here.come();
      await here.reload().purchase.look();
      assert.deepEqual(cart.getCartLines(), [{ id: "mug", quantity: 2 }]);
    });
  });

  it("an earlier start of the same lines came to nothing: the code of the visit after it leaves with its own order", async () => {
    const { here, shop } = world();
    here.purchase.start();
    await pass(60_000);
    // The buyer opens the link after it: only the second start has the code.
    cart.storedCoupon.write("lato");
    page.win.localStorage.setItem("bitsnap_link_coupon_cart", JSON.stringify({ projectID: TEST_KEY, code: "lato", at: Date.now(), since: Date.now() }));
    await pass(5000);
    const { purchaseId, handOverId } = here.purchase.start()!.request;
    await pass(5000);
    shop.take(purchaseId, { id: "a_1", orderId: "o_1", lines: cart.getCartLines(), code: "lato", method: "page", state: State.PAID, handOverId });
    await here.purchase.look();
    assert.deepEqual([cart.getCartLines(), cart.storedCoupon.read()], [[], undefined]);
  });

  it("the page around the cart hears when the order was made: a visit that began after it goes on (B160)", async () => {
    const { here, shop } = world();
    const { purchaseId, ...order } = here.buy()!;
    const at = Date.now();
    await pass(60_000, 5000);
    const heard: unknown[] = [];
    const hear = (event: Event) => void heard.push((event as CustomEvent).detail);
    page.win.addEventListener(CART_PAID_EVENT, hear);
    shop.take(purchaseId, { ...order, id: "a_1", method: "page", state: State.PAID });
    await here.purchase.look();
    page.win.removeEventListener(CART_PAID_EVENT, hear);
    assert.deepEqual(heard, [{ projectID: TEST_KEY, code: "lato", at }]);
  });

  it("an order that waits beside an open payment, and the next purchase is paid: both are told of, the newest first", async () => {
    const { here, shop } = world();
    await REACH.warned!({ here, shop } as World);
    const given = only(shop.live());
    const { purchaseId, orderId, lines: bought, code } = here.buy()!;
    shop.take(purchaseId, { id: orderId, orderId, lines: bought, code, method: "bank_transfer", state: State.PLACED }, [given.id]);
    await here.purchase.look();
    assert.equal(here.news(), "placed mayPass");
    fill();
    shop.next = "accept";
    await here.pay(here.openSheet());
    const paid = shop.live().find(({ id }) => id !== given.id)!;
    paid.state = State.PAID;
    await here.purchase.look();
    assert.deepEqual([here.news(), here.payments().map(({ id }) => id)], ["paid | placed mayPass", [paid.id, orderId, given.id]]);
    const back = here.reload();
    await quiet();
    assert.equal(back.news(), "placed mayPass");
  });

  it("whether the buyer may leave for the bank: a yes that took too long is a no", async () => {
    const { here, shop } = world();
    await REACH.bank!({ here, shop } as World);
    const { id } = only(shop.live());
    const { ask } = shop;
    const may = async (tookMs: number) => {
      shop.ask = (...args) => new Promise((resolve, reject) => setTimeout(() => void ask(...args).then(resolve, reject), tookMs));
      const answer = here.purchase.mayLeave(here.kept()[0]!.id, id, false);
      await pass(tookMs + 1000);
      return answer;
    };
    assert.deepEqual([await may(1000), await may(6000)], [true, false]);
    // No answer is a no, whatever was known before (B141).
    shop.ask = ask;
    shop.isDown = true;
    assert.equal(await here.purchase.mayLeave(here.kept()[0]!.id, id, false), false);
  });

  it("the gateway has just given the address: only something newer that is known here speaks against it", async () => {
    for (const [state, may] of [[State.OPEN, true], [State.ACCEPTED, false], [State.PAID, false], [State.ENDED, false], [State.REFUSED, false]] as const) {
      fill();
      const { here, shop } = world();
      await REACH.bank!({ here, shop } as World);
      const { id } = only(shop.live());
      const [purchase] = here.kept();
      shop.attempt(id)!.state = state;
      await here.purchase.look();
      assert.equal(await here.purchase.mayLeave(purchase!.id, id, true), may, `${state}`);
    }
  });

  it("a payment turns out to be paid when the buyer asks for another way: nobody ends it", async () => {
    const { here, shop } = world();
    await REACH.lost!({ here, shop } as World);
    shop.isDown = true;
    await pass(60_000, 5000);
    assert.equal(here.purchase.view().end.length, 1);
    shop.isDown = false;
    only(shop.live()).state = State.PAID;
    const { ask } = shop;
    const asked: (string | undefined)[] = [];
    shop.ask = (one, about, how) => (asked.push(how), ask(one, about, how));
    await here.purchase.payAnotherWay();
    assert.deepEqual([here.news(), asked.includes("end")], ["paid", false]);
  });

  it("the next purchase begins while the question about a paid one still waits: it does not ask forever", async () => {
    const { here, there, shop } = world();
    await REACH.lost!({ here, there, shop } as World);
    // The server has not been heard since, so what is ended is asked about first.
    shop.isDown = true;
    await pass(60_000, 5000);
    shop.isDown = false;
    const { ask } = shop;
    const held: (() => void)[] = [];
    shop.ask = async (...args) => {
      await new Promise<void>((go) => held.push(go));
      return ask(...args);
    };
    const { id } = here.purchase.view().blocks[0]!;
    const asking = here.purchase.payAnotherWay();
    await quiet();
    assert.equal(here.news(), "asking");
    // Another tab hears that it is paid, and this one tells of it at once. The buyer goes on to the next purchase.
    shop.ask = ask;
    only(shop.live()).state = State.PAID;
    await there.purchase.look();
    await pass(1000);
    assert.equal(here.news(), "paid");
    fill();
    shop.next = "accept";
    assert.equal(await here.pay(here.openSheet()), "accepted");
    assert.equal(here.kept().some((one) => one.id === id), false, "the paid one is forgotten");
    for (const go of held) go();
    await asking;
    assert.equal(here.news(), "confirming");
  });

  it("a question that breaks is over as well", async () => {
    const { here, shop } = world();
    await REACH.bank!({ here, shop } as World);
    const { ask } = shop;
    shop.ask = () => {
      throw new Error("broken");
    };
    await assert.rejects(here.purchase.check());
    shop.ask = ask;
    assert.equal(here.news(), "bank");
  });

  it("another tab writes over a payment that was just sent, and the server cannot be asked: this one still tells of it", async () => {
    const { here, there, shop } = world({ lagMs: 5000 });
    shop.next = "mute";
    void here.pay();
    await quiet();
    shop.isDown = true;
    // It has not heard of that payment yet.
    assert.ok(there.purchase.start("page"));
    await pass(6000);
    assert.deepEqual([here.isOpen(), here.payments().length], [true, 1]);
  });

  it("an end is not offered while a payment beside it cannot be ended: nobody could pay after it", async () => {
    const { here, shop } = world();
    await REACH.bank!({ here, shop } as World);
    here.purchase.emptied();
    await quiet();
    assert.equal(here.purchase.view().end.length, 1);
    // Another tab has begun the next purchase, and that payment is accepted.
    shop.take(here.purchase.id(), { id: "a_2", orderId: "o_2", method: "page", state: State.ACCEPTED });
    await here.purchase.look(true);
    assert.deepEqual([here.news(), here.isOpen(), here.purchase.view().end], ["accepted | bank", true, []]);
  });

  it("the cart is emptied: what became of its payment is asked at once", async () => {
    const { here, there, shop } = world();
    there.close();
    await REACH.bank!({ here, shop } as World);
    await quiet();
    // The shop learns of the end, and nobody has asked it yet.
    only(shop.live()).state = State.ENDED;
    assert.equal(here.news(), "bank");
    here.purchase.emptied();
    await quiet();
    assert.deepEqual([here.news(), here.isOpen()], ["ended", false]);
  });

  it("a payment that the shop refused is asked about once more, and never again", async () => {
    const { here, there, shop } = world();
    there.close();
    shop.next = "refuse";
    await here.pay();
    await pass(120_000, 5000);
    shop.looks = 0;
    await pass(300_000, 10_000);
    assert.equal(shop.looks, 0);
  });

  it("paid while the page is hidden: it is still news when the buyer comes", async () => {
    const { here, there, shop } = world();
    there.close();
    await REACH.taken!({ here, shop } as World);
    here.come(false);
    only(shop.live()).state = State.PAID;
    await here.purchase.look();
    const back = here.reload();
    assert.equal(back.news(), "paid");
    assert.equal(back.reload().news(), "");
  });

  it("a server of an older version names no order: it is paid, and what was bought leaves the cart", () => {
    const { here } = world();
    const { purchaseId } = here.purchase.start()!.request;
    // A wallet names its order itself, so the goods have the same name.
    cart.handOverCart(purchaseId, "o_1");
    here.purchase.trust(purchaseId, { orderId: "o_1", lines: cart.getCartLines(), code: "lato" });
    assert.deepEqual([here.news(), here.isOpen(), lines()], ["paid", false, []]);
  });

  it("an order is paid, and the server is asked again and again: the page hears of it once", async () => {
    const { here, shop } = world();
    let heard = 0;
    const listener = () => void heard++;
    page.win.addEventListener(CART_PAID_EVENT, listener);
    const { purchaseId, orderId, lines: bought } = here.buy()!;
    shop.take(purchaseId, { id: "a_1", orderId, lines: bought, method: "page", state: State.PAID });
    for (let at = 0; at < 3; at++) await here.purchase.look(true);
    page.win.removeEventListener(CART_PAID_EVENT, listener);
    assert.equal(heard, 1);
  });

  it("two orders that began in one second, and both are paid: each takes its own lines", async () => {
    const { here, shop } = world();
    cart.replaceLocalCartLines([{ productId: "mug", quantity: 1 }]);
    const { handOverId: first } = here.purchase.start()!.request;
    cart.appendLocalCartLines([{ id: "mug", quantity: 1 }]);
    const { purchaseId, handOverId: second } = here.purchase.start()!.request;
    shop.take(purchaseId, { id: "a_1", orderId: "o_1", lines: [{ id: "mug", quantity: 1 }], method: "page", state: State.OPEN, isStopAsked: true, handOverId: first });
    shop.take(purchaseId, { id: "a_2", orderId: "o_2", lines: [{ id: "mug", quantity: 2 }], method: "page", state: State.OPEN, handOverId: second }, ["a_1"]);
    shop.attempt("a_1")!.state = State.PAID;
    await here.purchase.look();
    assert.deepEqual(cart.getCartLines(), [{ id: "mug", quantity: 1 }]);
    shop.attempt("a_2")!.state = State.PAID;
    await here.purchase.look();
    assert.deepEqual(cart.getCartLines(), []);
  });

  it("a payment that was given up, then an order for a transfer, and the payment is charged: both are named, with the way to each", async () => {
    const { here, shop } = world();
    await REACH.warned!({ here, shop } as World);
    const given = only(shop.live());
    const { purchaseId, orderId, lines: bought, code } = here.buy()!;
    const placed = { id: orderId, orderId, lines: bought, code, method: "bank_transfer", state: State.PLACED, finishUrl: "https://shop.example/order" };
    assert.equal(shop.take(purchaseId, placed, [given.id]), undefined);
    await here.purchase.look();
    assert.deepEqual([here.news(), here.isOpen(), lines(), here.purchase.view().check], ["placed mayPass", false, [], [given.id]]);
    given.state = State.PAID;
    await here.purchase.check();
    assert.deepEqual([here.news(), here.payments().map(({ id, url }) => [id, url])], ["paidAndPlaced", [[given.id, undefined], [orderId, "https://shop.example/order"]]]);
  });

  it("two payments that were given up, then an order for a transfer, and both are charged: all three are named", async () => {
    const { here, shop } = world();
    await REACH.warned!({ here, shop } as World);
    const first = only(shop.live());
    const [online, later] = [here.buy()!, here.buy()!];
    assert.equal(shop.take(online.purchaseId, { id: "a_2", orderId: online.orderId, lines: online.lines, method: "page", state: State.OPEN, isStopAsked: true }, [first.id]), undefined);
    assert.equal(shop.take(later.purchaseId, { id: "a_3", orderId: later.orderId, lines: later.lines, method: "bank_transfer", state: State.PLACED }, [first.id, "a_2"]), undefined);
    first.state = shop.attempt("a_2")!.state = State.PAID;
    await here.purchase.look();
    assert.deepEqual([here.news(), here.payments().map(({ id }) => id).sort(), here.isOpen()], ["paidTwiceAndPlaced", [first.id, "a_2", "a_3"].sort(), false]);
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
      const { purchaseId, acceptedAttemptIds, handOverId } = here.purchase.start("revolut_pay")!.request;
      assert.equal(shop.take(purchaseId, { id, method: "revolut_pay", state: State.OPEN, lines: cart.getCartLines(), handOverId }, acceptedAttemptIds), undefined);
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
    const { purchaseId, handOverId } = here.purchase.start("inpost_pay")!.request;
    shop.take(purchaseId, { id: "ip_1", method: "inpost_pay", state: State.OPEN, lines: cart.getCartLines(), handOverId });
    await here.purchase.look();
    assert.deepEqual([here.isOpen(), here.purchase.isHeldFor("inpost_pay"), here.purchase.isHeldFor("revolut_pay")], [true, false, true]);
    only(shop.live()).state = State.PAID;
    await here.purchase.look();
    assert.deepEqual([here.news(), lines()], ["paid", []], "the server made the order, and its lines are known");
  });

  for (const isRefused of [true, false])
    it(`its button is pressed again after the cart was made anew, and the shop ${isRefused ? "refuses" : "goes on with its order"}`, async () => {
      const { here, shop } = world();
      const { purchaseId, handOverId } = here.purchase.start("revolut_pay")!.request;
      shop.take(purchaseId, { id: "r_1", method: "revolut_pay", state: State.OPEN, lines: [{ id: "mug", quantity: 1 }], code: "lato", handOverId });
      await here.purchase.look();
      empty();
      cart.appendLocalCartLines([{ id: "mug", quantity: 1 }]);
      const again = here.purchase.start("revolut_pay")!;
      assert.equal(again.isAgain, true);
      // The order is for what the cart has now, and the server gives it the new name (`keepHandOver`).
      if (!isRefused) shop.attempt("r_1")!.handOverId = again.request.handOverId;
      shop.attempt("r_1")!.state = State.PAID;
      await here.purchase.look();
      assert.deepEqual(cart.getCartLines(), isRefused ? [{ id: "mug", quantity: 1 }] : []);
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
    assert.deepEqual([tab.isOpen(), tab.news(), page.win.localStorage.getItem(OLD_KEY)], [false, "", null]);
    shop.take("c_old", { id: "a_1", orderId: "c_old", method: "page", state: State.PAID, lines: cart.getCartLines() });
    await pass(61_000, 10_000);
    tab.come();
    await quiet();
    assert.deepEqual([lines(), tab.news()], [[], "paid"]);
  });
});

describe("two tabs that write at the same moment", () => {
  it("the payment that began in one of them stays known, and the other one learns of it", async () => {
    const { shop, here, there } = world({ lagMs: 40 });
    shop.next = "bank";
    await here.pay(here.openSheet());
    // It has not read yet what the first one wrote, and writes over it.
    assert.ok(there.buy());
    assert.equal(there.news(), "");
    await pass(90_000, 5000);
    for (const tab of [here, there]) assert.deepEqual([tab.news(), tab.payments().map(({ id }) => id)], ["bank", shop.live().map(({ id }) => id)]);
  });

  it("the other one writes over a payment that was just sent, and it reaches the shop late: both learn of it", async () => {
    const { shop, here, there } = world({ lagMs: 5000 });
    const sheet = here.openSheet();
    shop.next = "late";
    void here.pay(sheet);
    assert.ok(there.buy());
    await pass(29_000, 1000);
    assert.equal(here.news(), "checking", "it can still come");
    await pass(120_000, 5000);
    const { id } = only(shop.live());
    for (const tab of [here, there]) assert.deepEqual([tab.isOpen(), tab.payments().map((one) => one.id)], [true, [id]]);
  });

  for (const [name, isWritten] of [["was just sent", false], ["the server has told more of", true]] as const)
    it(`both know the purchase, and the other one writes over a payment that ${name}: this tab keeps it`, async () => {
      const { shop, here, there } = world({ lagMs: 5000 });
      await pass(6000);
      assert.equal(here.purchase.id(), there.purchase.id());
      if (!isWritten) {
        shop.next = "late";
        void here.pay();
        assert.ok(there.buy());
        await pass(6000);
        assert.deepEqual([here.news(), here.isOpen()], ["checking", true]);
        return;
      }
      shop.next = "bank";
      await here.pay();
      await pass(6000);
      const { ask } = shop;
      let answer = () => {};
      shop.ask = async (...args) => {
        const early = await ask(...args);
        await new Promise<void>((resolve) => (answer = resolve));
        return early;
      };
      const asking = there.purchase.look();
      await quiet();
      shop.ask = ask;
      await pass(1000);
      only(shop.live()).state = State.ENDED;
      await here.purchase.look();
      answer();
      await asking;
      const { ask: later } = shop;
      shop.ask = () => new Promise(() => {});
      await pass(6000);
      assert.deepEqual([here.news(), here.isOpen()], ["ended", false]);
      shop.ask = later;
    });

  it("a purchase is over here, and a tab that knows less writes it once more: it is not open again", async () => {
    const { shop, here, there } = world({ lagMs: 40 });
    await pass(100, 50);
    await here.pay();
    await pass(100, 50);
    const { ask } = shop;
    shop.ask = async (...args) => {
      const early = await ask(...args);
      await new Promise<void>((resolve) => (answer = resolve));
      return early;
    };
    let answer = () => {};
    const asking = there.purchase.look();
    await quiet();
    shop.ask = ask;
    only(shop.live()).state = State.PAID;
    await here.purchase.look();
    assert.equal(here.news(), "paid");
    fill();
    // The next purchase begins, so the one before is forgotten here.
    assert.ok(here.purchase.start());
    answer();
    await asking;
    shop.ask = () => new Promise(() => {});
    await pass(100, 50);
    assert.deepEqual([here.news(), here.isOpen()], ["", false]);
  });

  it("the shop took nothing for a payment, and the other tab writes it once more: it does not come back", async () => {
    const { shop, here, there } = world({ lagMs: 40 });
    await pass(100, 50);
    const { request } = here.purchase.start("apple_pay", { id: "c_refused", lines: [], read: [] })!;
    await pass(100, 50);
    assert.equal(there.news(), "checking");
    here.purchase.drop(request.purchaseId, "c_refused", undefined);
    await there.purchase.look();
    shop.ask = () => new Promise(() => {});
    await pass(100, 50);
    assert.deepEqual([here.news(), here.isOpen()], ["", false]);
  });

  it("the shop took nothing for a payment of the other one: it does not come back here", async () => {
    const { here, there } = world({ lagMs: 40 });
    const { request } = here.purchase.start("apple_pay", { id: "c_refused", lines: [], read: [] })!;
    await pass(100, 50);
    assert.equal(there.news(), "checking");
    here.purchase.drop(request.purchaseId, "c_refused", undefined);
    await pass(100, 50);
    assert.deepEqual([there.news(), there.isOpen()], ["", false]);
  });
});

it("an order that waits, beside another one, or beside a payment at the bank after it was paid", async () => {
  for (const other of [State.PLACED, State.ACCEPTED]) {
    const { here, shop } = world();
    const id = here.purchase.start()!.request.purchaseId;
    shop.take(id, { id: "a_1", orderId: "o_1", method: "bank_transfer", state: State.PLACED });
    shop.take(id, { id: "a_2", orderId: "o_2", method: "page", state: other }, ["a_1"]);
    await here.purchase.look();
    assert.equal(here.news(), other === State.PLACED ? "placedTwice" : "placed acceptedToo");
    shop.attempt("a_1")!.state = State.PAID;
    await here.purchase.look();
    assert.equal(here.news(), other === State.PLACED ? "paidAndPlaced" : "paid acceptedToo");
  }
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
  const SHOWN = Number(process.env.PURCHASE_SHOWN ?? 3);
  const ACTIONS = [
    "sheet", "sheets", "sheets", "both", "both", "pay", "pay", "pay", "check", "other", "other", "finish", "reload", "hide", "come",
    "time", "time", "day", "month", "confirm", "confirm all", "wait for the bank", "cancel", "again", "again", "again", "buy", "buy", "order page",
    "order page", "order page", "order page", "down", "empty", "add", "add", "take out", "link", "drawer", "express", "express", "provider", "provider", "pay the placed one",
  ] as const;

  /** The pieces in the cart, one by one: what was bought is known without the code that is tested. */
  type Piece = { id: number; product: string };
  const PRODUCTS = ["mug", "cup"];

  const reached = new Map<string, number>();
  for (const lagMs of [0, 40, 5000]) {
    it(`${SEQUENCES} sequences, and a tab reads what the other one wrote after ${lagMs} ms`, async () => {
      const wrong: string[] = [];
      for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) {
        await sequence(seed).catch((error: Error) => void wrong.push(error.message));
        for (const tab of openTabs) tab.close();
      }
      assert.equal(wrong.length, 0, `${wrong.length} of ${SEQUENCES}:\n${wrong.slice(0, SHOWN).join("\n\n")}`);

      async function sequence(seed: number) {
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
        /** What was in the cart, and which visit had brought the code, at the press that made the order. */
        const handed = new Map<string, { pieces: Piece[]; visit: number | undefined }>();
        const taken = new Set<string>();
        /** The purchase of an order that a provider's button made. */
        const expressOf = new Map<string, string>();
        /** The visit of the code in the cart. */
        let visit: number | undefined;
        const link = () => {
          visit = Date.now();
          cart.storedCoupon.write("lato");
          page.win.localStorage.setItem("bitsnap_link_coupon_cart", JSON.stringify({ projectID: TEST_KEY, code: "lato", at: visit, since: visit }));
        };
        /** What the buyer had on a screen: a payment and what was said of it. */
        const read = new Set<string>();
        for (const tab of tabs) watch(tab);
        function watch(tab: Tab) {
          const { start } = tab.purchase;
          tab.purchase.start = (...args) => {
            const started = start(...args);
            if (started != null) handed.set(started.request.handOverId, { pieces: [...pieces], visit });
            return started;
          };
        }
        function checkCart() {
          for (const { orderId, lines: bought, code, handOverId = orderId } of shop.heard) {
            if (taken.has(orderId)) continue;
            taken.add(orderId);
            const own = handed.get(handOverId);
            for (const { id: product, quantity } of bought) {
              const gone = (own?.pieces ?? []).filter((piece) => piece.product === product && pieces.includes(piece)).slice(0, quantity);
              pieces = pieces.filter((piece) => !gone.includes(piece));
            }
            if (code != null && own?.visit === visit) visit = undefined;
          }
          const count = (list: { product: string }[]) => PRODUCTS.map((product) => list.filter((piece) => piece.product === product).length).join();
          const inCart = cart.getCartLines().flatMap(({ id, quantity }) => Array.from({ length: quantity }, () => ({ product: id })));
          if (count(inCart) !== count(pieces)) fail(`the cart has ${count(inCart)} and not ${count(pieces)} of ${PRODUCTS.join()}`);
          if ((cart.storedCoupon.read() != null) !== (visit != null)) fail(`the code of ${visit == null ? "a visit that was paid is in the cart" : "this visit is gone"}`);
        }
        /** The buyer reads the screens before they press something. */
        function readScreens() {
          for (const each of tabs) {
            if (!each.isDrawn || !each.isVisible) continue;
            for (const { news, payments } of each.purchase.view().blocks) {
              if (news[0] === "asking") continue;
              for (const { id, state } of payments) read.add(`${(shop.attempt(id) ?? shop.all().find((one) => one.orderId === id || (one.method === id && one.state === State.PAID)))?.id ?? id}:${state}`);
            }
          }
        }
        /** What every open drawer says, against what is true at the shop. */
        function checkScreens() {
          readScreens();
          for (const each of tabs) {
            const { blocks, isOpen, refusal, check, end } = each.purchase.view();
            for (const { news, payments } of blocks) {
              for (const word of news) reached.set(word, (reached.get(word) ?? 0) + 1);
              if (news[0] === "asking") continue;
              // What only the app of the payment has confirmed is called by its order, or by its method.
              const meant = payments.map(({ id }) => shop.attempt(id) ?? shop.all().find((one) => one.orderId === id || (one.method === id && one.state === State.PAID)));
              const really = meant.map((attempt) => attempt?.state);
              const untrue = payments.find(({ state }, i) => state === State.PAID && really[i] !== State.PAID);
              if (untrue != null) fail(`${untrue.id} is paid, says the drawer, and it is ${really[payments.indexOf(untrue)]}`);
              // Paid wins later over an end.
              if (/ended|failed/.test(news[0]!) && ![State.ENDED, State.REFUSED, State.PAID].includes(really[0] as 2)) fail(`"${news[0]}" about a payment that is ${really[0]}`);
              if (news[0] === "ended" && really[0] === State.REFUSED) fail("a refusal is no cancellation");
              if (/^paidTwice/.test(news[0]!) !== payments.filter(({ state }) => state === State.PAID).length > 1) fail(`"${news[0]}" about ${JSON.stringify(payments)}`);
            }
            const isOver = (id: string) => shop.of(id).some(({ state }) => state === State.PAID || state === State.PLACED) && each.kept().some((one) => one.id === id && one.sent.length === 0);
            if (isOpen && blocks.length > 0 && blocks.every(({ id, news }) => /^(paid|placed)/.test(news[0]!) && isOver(id))) fail("a purchase that is over holds the next one");
            if (refusal === "failed" && blocks[0]?.news[0] === "paid" && isOpen) fail("paid and not paid at once");
            for (const id of [...check, ...end]) if (!blocks.some(({ payments }) => payments.some((one) => one.id === id))) fail(`an action about ${id}, and nobody reads of it`);
          }
        }

        add("mug");
        add("mug");
        link();
        const pay = (tab: Tab, session: WalletSession | undefined) => {
          if (session != null) void tab.pay(session);
        };

        for (let step = 0; step < 18; step++) {
          const at = pick() < 0.5 ? 0 : 1;
          const tab = tabs[at]!;
          // Often the buyer does what the text says.
          const { end } = tab.purchase.view();
          const isWarned = () => !tab.isOpen() && tab.payments().some(({ state }) => state !== State.PAID);
          const sensible = isWarned() ? "again" : end.length > 0 ? "other" : "sheet";
          const what = pick() < 0.3 ? sensible : one(ACTIONS);
          shop.next = one(["accept", "accept", "refuse", "bank", "page", "lostBefore", "lostAfter", "late", "mute"]);
          shop.canEnd = pick() < 0.5;
          log.push(`${at} ${what} ${shop.next}${shop.canEnd ? "" : " cannot end"} | ${tabs.map((one) => `${one.news() || "-"}${one.isOpen() ? " open" : ""}`).join(" / ")} | ${pieces.map(({ product }) => product).join()}`);
          if (what === "add") add(one(PRODUCTS));
          if (what === "take out") takeOut(one(PRODUCTS));
          // Nobody presses, opens a link and presses again within a second, which is all that the server tells of a time.
          if (what === "express") (await pass(1100), readScreens());
          // Another tab can be late, but a page that loads reads what the browser has.
          if (what === "reload") (await pass(lagMs), readScreens());
          if (what === "link") (await pass(1100), link(), await pass(1100));
          if (what === "sheet") tab.openSheet();
          if (what === "sheets") for (const each of tabs) each.openSheet();
          if (what === "both") for (const each of tabs) pay(each, each.sessions.at(-1));
          // Not awaited: the other tab goes on meanwhile.
          if (what === "pay" && tab.sessions.length > 0) pay(tab, one(tab.sessions));
          // The buyer read the warning and pays all the same.
          if (what === "again" && isWarned()) (tab.openDrawer(), tab.come(), readScreens(), pay(tab, tab.openSheet()));
          if (what === "check") void tab.purchase.check();
          if (what === "other") void tab.purchase.payAnotherWay();
          if (what === "drawer") tab.isDrawn ? tab.closeDrawer() : tab.openDrawer();
          if (what === "finish") {
            const id = tab.payments().find(({ url }) => url != null)?.id;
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
          // The shop hears of the money, or takes the order back.
          if (what === "pay the placed one") {
            const placed = shop.all().filter(({ state }) => state === State.PLACED);
            if (placed.length > 0) one(placed).state = one([State.PAID, State.ENDED]);
          }
          if (what === "buy" && pieces.length > 0) {
            const made = tab.buy();
            // `/buy` asks the server as well.
            if (made != null) orders.push(made);
          }
          if (what === "express" && pieces.length > 0) {
            const lines = cart.getCartLines();
            const code = cart.storedCoupon.read();
            const started = tab.purchase.start("revolut_pay");
            const id = `r_${seed}_${step}`;
            if (started != null && shop.isDown === false) {
              const { purchaseId, acceptedAttemptIds, handOverId } = started.request;
              const [live, young] = [shop.live().map(({ id }) => id), shop.young()];
              const why = shop.take(purchaseId, { id: `a_${id}`, orderId: id, method: "revolut_pay", state: State.OPEN, lines, code, handOverId }, acceptedAttemptIds);
              if (why == null && live.length > 0) (shop.second.push({ id: `a_${id}`, live, young, accepted: acceptedAttemptIds }), expressOf.set(id, purchaseId));
            }
          }
          // Its app says so in this tab, whether the shop can be reached or not.
          if (what === "provider") {
            const open = shop.unfinished().filter(({ method }) => method === "revolut_pay");
            if (open.length > 0) {
              const attempt = open[0]!;
              attempt.state = State.PAID;
              const { id } = tab.kept().find(({ id }) => shop.of(id).includes(attempt)) ?? {};
              if (id != null) tab.purchase.confirmed(id, "revolut_pay", pick() < 0.5 ? { orderId: attempt.orderId } : {});
              void tab.purchase.look();
            }
          }
          if (what === "order page" && orders.length > 0) {
            // The buyer reads the warning there, and accepts it or not. The quantity can be changed there as well.
            // Often it is the order beside a payment that was given up.
            const beside = orders.filter(({ purchaseId }) => newsOf(shop.of(purchaseId)).accept.length > 0);
            const { purchaseId, orderId, lines, code, handOverId } = one(beside.length > 0 && pick() < 0.5 ? beside : orders);
            const same = shop.of(purchaseId).find((one) => one.orderId === orderId)?.lines;
            const bought = same ?? lines.map(({ id, quantity }) => ({ id, quantity: pick() < 0.3 ? one([1, quantity + 1]) : quantity }));
            const accepted = pick() < 0.5 ? newsOf(shop.of(purchaseId)).accept.map(({ id }) => id) : [];
            const isLater = pick() < 0.5;
            const how = isLater ? { method: "bank_transfer", state: State.PLACED } : { method: "page", state: State.OPEN, finishUrl: "https://pay.example/a" };
            shop.take(purchaseId, { id: `a_${seed}_${step}`, orderId, lines: bought, code, handOverId, ...how }, accepted);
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
          if (process.env.PURCHASE_TRACE) log.push(`   ${JSON.stringify([shop.all(), ...tabs.map((one) => one.kept())])}`);
          checkCart();
          checkScreens();
          if (shop.unread.length > 0) fail(`a payment accepts what the buyer did not read: ${shop.unread[0]!.join()}`);
          if (pieces.length === 0 && pick() < 0.7) {
            add("mug");
            add("mug");
          }
        }
        for (const { live, young, accepted, id } of shop.second) {
          const { orderId: its = "" } = shop.attempt(id) ?? {};
          const purchase = expressOf.get(its) ?? [...orders, ...shop.requests].find(({ orderId }) => orderId === its)?.purchaseId ?? "";
          const unread = live.filter((other) => !accepted.includes(other) && (shop.of(purchase).some((one) => one.id === other) || (!young.includes(other) && ![State.UNKNOWN, State.OPEN].some((state) => read.has(`${other}:${state}`)))));
          if (unread.length > 0) fail(`${id} began while ${unread.join()} could be paid, without its warning`);
        }

        // Everything answers again, sometimes the bank confirms what is left, and the time passes.
        shop.isDown = false;
        if (pick() < 0.3) for (const each of shop.unfinished()) if (each.state !== State.UNKNOWN) each.state = State.PAID;
        await pass(6000);
        for (const tab of tabs) (tab.openDrawer(), tab.come());
        await pass(130_000, 5000);
        checkCart();
        checkScreens();
        const views = tabs.map(({ purchase }) => purchase.view());
        if (views[0]!.isOpen !== views[1]!.isOpen) fail(`the tabs do not agree: ${JSON.stringify(views)}`);
        for (const { blocks, isOpen, check, end } of views) if (isOpen && check.length + end.length === 0) fail(`the buyer has nothing to press: ${JSON.stringify(blocks)}`);
        // Every payment that took money, or still can, is on the screen or was there as it is now.
        for (const attempt of shop.all()) {
          const { state } = attempt;
          if (state === State.ENDED || state === State.REFUSED || Date.now() - attempt.at > 28 * DAY_MS) continue;
          const isNow = tabs[0]!.payments().some((one) => one.id === attempt.id && one.state === state);
          const isSettled = state === State.PAID || state === State.PLACED;
          if (!isNow && !(isSettled && read.has(`${attempt.id}:${state}`))) fail(`${attempt.id} is ${PaymentState[state]}, and nobody told the buyer`);
        }
        // What the browser still knows of is what the shop says.
        for (const { id, answer, sent } of tabs.flatMap((tab) => tab.kept())) {
          if (sent.length > 0) fail(`nobody was told of ${sent[0]!.id}`);
          const really = shop.of(id).filter(({ state }) => state === State.PAID).map(({ id }) => id).join();
          const known = (answer?.attempts ?? []).filter(({ state }) => state === State.PAID).map(({ id }) => id).join();
          if (really !== known) fail(`paid is ${really}, and the cart knows ${known}`);
        }
        // An action that is offered does something: what it was about is ended, or the buyer is warned of it.
        const [tab] = tabs;
        const { end } = tab!.purchase.view();
        if (end.length > 0) {
          await tab!.purchase.payAnotherWay();
          const left = tab!.purchase.view().end.filter((id) => end.includes(id));
          if (left.length > 0 || tab!.isOpen()) fail(`"Pay another way" did nothing for ${left.join()}: ${tab!.news()}`);
        }
      }
    });
  }
  it("the sequences reach everything the buyer can read", () => {
    for (const news of [
      "paid", "placed", "mayPass", "accepted", "bank", "page", "confirming", "unconfirmed", "checking", "unchecked", "warned", "ended", "failed",
      // Too rare for a short run; each has a test of its own above.
      ...(SEQUENCES >= 2500 ? ["paidTwice", "paidAndPlaced", "placedTwice", "acceptedToo"] : []),
    ])
      assert.ok((reached.get(news) ?? 0) > 2, `${news}: ${JSON.stringify([...reached])}`);
  });
});
