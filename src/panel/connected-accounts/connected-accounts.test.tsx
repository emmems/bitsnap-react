import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { create, fromBinary, toBinary, type DescMessage, type MessageInitShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { setupReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import {
  BoolResponseSchema,
  FailureMessage,
  UserPanelListLoginIdentitiesRequestSchema,
  UserPanelListLoginIdentitiesResponseSchema,
  UserPanelLogoutRequestSchema,
  UserPanelRemoveLoginIdentityRequestSchema,
  UserPanelRequestEmailChangeResponseSchema,
  type UserPanelLoginIdentitySchema,
} from "../../gen/proto/public/v1/public_api_pb";
import { resetPanelOriginCache } from "../../captcha/panel-origin.ts";
import { setLocale } from "../../components/checkout/locale";
import { setPanelConfig } from "../config.ts";
import { getPanelSession, savePanelSession } from "../session-storage.ts";

const page = setupReactPage("https://konto.example.test/panel?state=%22profile%22");

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let PanelProvider: typeof import("../PanelProvider.tsx").PanelProvider;
let Panel: typeof import("../components/PanelPage.tsx").default;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  ({ PanelProvider } = await import("../PanelProvider.tsx"));
  Panel = (await import("../components/PanelPage.tsx")).default;
});

type Identity = MessageInitShape<typeof UserPanelLoginIdentitySchema>;
const GOOGLE = {
  id: "g1",
  provider: "google",
  providerEmail: "anna@firma.example",
  createdAt: timestampFromDate(new Date("2026-12-03T10:00:00Z")),
} satisfies Identity;
const APPLE = { id: "a1", provider: "apple" } satisfies Identity;
const FACEBOOK = { id: "f1", provider: "facebook", providerEmail: "anna@example.com" } satisfies Identity;

/** What the server has; `null`: a server without the methods. */
let identities: Identity[] | null;
/** Whether the session came through a connected account, so a removal ends it. */
let throughLink: boolean;
let alive: boolean;
let removeAnswer: "ok" | "offline" | "error" | FailureMessage;
let listOffline: boolean;
let hold: Promise<void> | undefined;
let lists: string[];
let removals: Array<{ accessToken: string; id: string }>;
let logouts: string[];
/** Attempts to leave or reload the page, which jsdom only reports. */
let navigations = 0;
page.dom.virtualConsole.on("jsdomError", (error: Error) => {
  if (/navigation/i.test(error.message)) navigations += 1;
});

const roots: Array<{ unmount: () => void }> = [];
const originalError = console.error;
const originalWarn = console.warn;

function proto<T extends DescMessage>(schema: T, init: MessageInitShape<T>) {
  return new Response(toBinary(schema, create(schema, init)) as BodyInit, {
    status: 200,
    headers: { "Content-Type": "application/proto" },
  });
}
const failure = (value: FailureMessage) => ({ result: { case: "failure" as const, value } });

beforeEach(() => {
  setLocale("pl");
  setPanelConfig({ projectID: undefined, host: undefined, loginURL: "/panel/login" });
  page.win.localStorage.clear();
  page.win.sessionStorage.clear();
  page.win.history.replaceState(null, "", "/panel?state=%22profile%22");
  savePanelSession(undefined, "token", "anna@example.com");
  resetPanelOriginCache();
  identities = [GOOGLE, APPLE, FACEBOOK];
  throughLink = false;
  alive = true;
  removeAnswer = "ok";
  listOffline = false;
  hold = undefined;
  lists = [];
  removals = [];
  logouts = [];
  navigations = 0;
  globalThis.fetch = (async (input: string | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.endsWith("/api/panel-origin")) return Response.json({ panelOrigin: "https://konto.example.test" });
    const body = init?.body as Uint8Array;
    if (url.endsWith("/UserPanelListLoginIdentities")) {
      lists.push(fromBinary(UserPanelListLoginIdentitiesRequestSchema, body).accessToken);
      if (listOffline) throw new TypeError("Failed to fetch");
      if (identities == null) return Response.json({ code: "unimplemented" }, { status: 501 });
      return proto(
        UserPanelListLoginIdentitiesResponseSchema,
        alive ? { result: { case: "success", value: { identities } } } : failure(FailureMessage.UNAUTHORIZED),
      );
    }
    if (url.endsWith("/UserPanelRemoveLoginIdentity")) {
      const { accessToken, id } = fromBinary(UserPanelRemoveLoginIdentityRequestSchema, body);
      removals.push({ accessToken, id });
      await hold;
      if (removeAnswer === "offline") throw new TypeError("Failed to fetch");
      if (removeAnswer === "error") return Response.json({ code: "internal" }, { status: 500 });
      if (removeAnswer !== "ok") return proto(BoolResponseSchema, failure(removeAnswer));
      identities = identities!.filter((identity) => identity.id !== id);
      if (throughLink) alive = false;
      return proto(BoolResponseSchema, { result: { case: "success", value: {} } });
    }
    if (url.endsWith("/UserPanelRequestEmailChange")) {
      return proto(UserPanelRequestEmailChangeResponseSchema, failure(FailureMessage.EMAIL_CODE_REQUIRED));
    }
    if (url.endsWith("/UserPanelLogout")) {
      logouts.push(fromBinary(UserPanelLogoutRequestSchema, body).accessToken);
      return proto(BoolResponseSchema, { result: { case: "success", value: {} } });
    }
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  console.error = () => {};
  console.warn = () => {};
});

afterEach(async () => {
  console.error = originalError;
  console.warn = originalWarn;
  setLocale(undefined);
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
});

const settle = (ms = 60) => React.act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const doc = () => page.win.document;
const text = () => doc().querySelector("main")?.textContent ?? "";
const button = (label: string) =>
  Array.from(doc().querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label,
  );
const rows = () => Array.from(doc().querySelectorAll('ul[role="list"] > li'));
const alertText = () => doc().querySelector('[role="group"] [role="alert"]')?.textContent;
const focused = () => doc().activeElement as HTMLElement;

const tree = () => (
  <PanelProvider analytics={false}>
    <Panel />
  </PanelProvider>
);

async function mount() {
  const container = doc().createElement("div");
  doc().body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => root.render(tree()));
  await settle();
  return root;
}

async function click(label: string) {
  const target = button(label);
  assert.ok(target, `a button "${label}"`);
  await React.act(async () => target.click());
  await settle();
}

/** Asks about the Google account and confirms. */
async function disconnectGoogle() {
  await click("Odłącz Google, anna@firma.example");
  await click("Odłącz konto");
}

describe("connected accounts in the panel", () => {
  it("lists each account with its address and date", async () => {
    await mount();
    assert.deepEqual(lists, ["token"]);
    assert.ok(text().includes("Połączone konta"));
    assert.deepEqual(rows().map((row) => row.querySelector("svg")?.getAttribute("aria-hidden")), ["true", "true", "true"]);
    assert.deepEqual(
      rows().map((row) => Array.from(row.querySelectorAll("p"), (p) => p.textContent)),
      [["Google", "anna@firma.example", "Połączono 3 gru 2026"], ["Apple"], ["Facebook", "anna@example.com"]],
    );
    assert.ok(button("Odłącz Apple"), "no address, no stray comma");
  });

  it("is in English too, and lists a provider it does not know", async () => {
    setLocale("en");
    identities = [{ ...GOOGLE, provider: "myspace" }];
    await mount();
    assert.ok(text().includes("Connected accounts"));
    assert.match(rows()[0]!.textContent!, /^myspaceanna@firma\.exampleConnected on Dec 3, 2026/);
  });

  it("shows nothing without a connection, with an older server and when the list fails", async () => {
    const cases: Array<[string, () => void]> = [
      ["none connected", () => (identities = [])],
      ["older server", () => (identities = null)],
      ["session refused", () => (alive = false)],
      ["offline", () => (listOffline = true)],
    ];
    for (const [name, prepare] of cases) {
      identities = [GOOGLE];
      alive = true;
      listOffline = false;
      lists = [];
      prepare();
      const root = await mount();
      assert.equal(lists.length, 1, `${name}: asked once`);
      assert.doesNotMatch(text(), /Połączone|Odłącz/, name);
      assert.ok(button("Zmień adres e-mail") && button("Wyloguj się"), name);
      await React.act(async () => root.unmount());
    }
  });

  it("does not ask in a shop's panel", async () => {
    setPanelConfig({ projectID: TEST_KEY });
    savePanelSession(TEST_KEY, "shop-token", "anna@example.com");
    await mount();
    assert.deepEqual(lists, []);
    assert.doesNotMatch(text(), /Połączone konta/);
  });

  it("says what a disconnection does before it does it; Escape and Anuluj change nothing", async () => {
    await mount();
    await click("Odłącz Google, anna@firma.example");
    const question = doc().querySelector<HTMLElement>('[role="group"]')!;
    assert.ok(focused() === question, "the question has the focus");
    assert.equal(doc().getElementById(question.getAttribute("aria-labelledby")!)?.textContent, "Odłączyć konto Google?");
    const effects = doc().getElementById(question.getAttribute("aria-describedby")!)!.textContent!;
    assert.match(effects, /Zalogujesz się kodem z maila albo innym połączonym kontem\./);
    assert.match(effects, /Wylogujemy wszystkie urządzenia zalogowane przez połączone konto, także to, jeśli jest tak zalogowane\./);
    assert.match(effects, /Telefony przestaną dostawać powiadomienia .*gdy zamkniesz aplikację i otworzysz ją ponownie/);

    await React.act(async () =>
      void question.dispatchEvent(new page.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    assert.equal(doc().querySelector('[role="group"]'), null);
    assert.ok(focused() === button("Odłącz Google, anna@firma.example"), "back on the row's button");

    await click("Odłącz Apple");
    await click("Anuluj");
    assert.ok(focused() === button("Odłącz Apple"), "the focus");
    assert.deepEqual(removals, []);
  });

  it("disconnects, says so and keeps the session of an e-mail code", async () => {
    await mount();
    await disconnectGoogle();
    assert.deepEqual(removals, [{ accessToken: "token", id: "g1" }]);
    assert.equal(rows().length, 2);
    assert.equal(focused().textContent, "Konto Google jest odłączone.");
    assert.equal(getPanelSession(), "token");
    assert.ok(button("Zmień adres e-mail"));
    assert.equal(navigations, 0);
  });

  it("keeps the message after the last account is gone, until the next visit", async () => {
    identities = [GOOGLE];
    const root = await mount();
    await disconnectGoogle();
    assert.equal(rows().length, 0);
    assert.equal(focused().textContent, "Konto Google jest odłączone.");
    await React.act(async () => root.unmount());
    await mount();
    assert.doesNotMatch(text(), /Połączone konta/);
  });

  it("sends one request while it waits", async () => {
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    await mount();
    await disconnectGoogle();
    const waiting = button("Odłączamy…")!;
    assert.equal(waiting.disabled, true);
    assert.equal(waiting.getAttribute("aria-busy"), "true");
    assert.ok(["Anuluj", "Odłącz Apple"].every((label) => button(label)!.disabled));
    await React.act(async () =>
      void waiting.dispatchEvent(new page.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    assert.ok(doc().querySelector('[role="group"]'), "Escape waits too");
    release();
    await settle();
    assert.equal(removals.length, 1);
    assert.equal(rows().length, 2);
  });

  it("treats LOGIN_IDENTITY_NOT_FOUND as disconnected", async () => {
    removeAnswer = FailureMessage.LOGIN_IDENTITY_NOT_FOUND;
    identities = [GOOGLE, APPLE];
    await mount();
    identities = [APPLE];
    await disconnectGoogle();
    assert.deepEqual(rows().map((row) => row.querySelector("p")?.textContent), ["Apple"]);
    assert.equal(focused().textContent, "Konto Google jest odłączone.");
  });

  it("removes the row also when the list cannot be read again", async () => {
    await mount();
    listOffline = true;
    await disconnectGoogle();
    assert.equal(rows().length, 2);
    assert.equal(getPanelSession(), "token");
  });

  it("keeps the question open with a message when it did not work, and a retry does", async () => {
    await mount();
    await click("Odłącz Google, anna@firma.example");
    assert.equal(alertText(), "", "the alert is there before its text");
    for (const [answer, message] of [
      ["offline", "Brak połączenia. Sprawdź internet i spróbuj ponownie."],
      ["error", "Nie udało się odłączyć konta. Spróbuj ponownie."],
      [FailureMessage.UNKNOWN, "Nie udało się odłączyć konta. Spróbuj ponownie."],
    ] as const) {
      removeAnswer = answer;
      await click("Odłącz konto");
      assert.equal(alertText(), message);
      assert.ok(focused() === button("Odłącz konto"), "the focus");
      assert.equal(rows().length, 3);
    }
    removeAnswer = "ok";
    await click("Odłącz konto");
    assert.equal(rows().length, 2);
  });

  it("when the removal ended this session: says so, drops it and leads to the code", async (t) => {
    throughLink = true;
    const root = await mount();
    await disconnectGoogle();
    // The panel looks into the storage at each render, and the session is gone from there.
    await React.act(async () => root.render(tree()));
    assert.match(focused().textContent!, /^Konto Google jest odłączone\. To urządzenie było zalogowane przez połączone konto/);
    assert.equal(getPanelSession(), undefined, "the dead session is dropped");
    assert.equal(button("Zmień adres e-mail"), undefined);
    assert.equal(rows().length, 0);
    assert.equal(navigations, 0, "the buyer reads the message first");
    const set = t.mock.method(URLSearchParams.prototype, "set");
    const pageSet = t.mock.method(page.win.URLSearchParams.prototype, "set");
    await click("Zaloguj się");
    assert.equal(navigations, 1);
    assert.ok([...set.mock.calls, ...pageSet.mock.calls].some(({ arguments: [name, value] }) => name === "bs_auth_error" && value === "use_code"));
  });

  it("when the session had ended before: asks for a sign-in and does not claim a disconnection", async () => {
    await mount();
    removeAnswer = FailureMessage.UNAUTHORIZED;
    await disconnectGoogle();
    assert.match(text(), /Ta sesja już się zakończyła\. Zaloguj się kodem z maila/);
    assert.doesNotMatch(text(), /jest odłączone/);
    assert.equal(getPanelSession(), undefined);
  });
});

describe("an action that needs a sign-in with the code", () => {
  it("the e-mail change explains it, signs out and opens the login page at the code", async (t) => {
    page.win.sessionStorage.setItem("bitsnap-login-pending:email-change::other", "{}");
    await mount();
    await click("Zmień adres e-mail");
    const input = doc().querySelector<HTMLInputElement>('input[type="email"]')!;
    const setValue = Object.getOwnPropertyDescriptor(page.win.HTMLInputElement.prototype, "value")!.set!;
    await React.act(async () => {
      setValue.call(input, "nowa@example.com");
      input.dispatchEvent(new page.win.Event("input", { bubbles: true }));
    });
    await React.act(async () => void input.form!.dispatchEvent(new page.win.Event("submit", { bubbles: true, cancelable: true })));
    await settle();
    assert.match(focused().textContent!, /^Zaloguj się kodem z maila, żeby to zrobić\./);
    assert.equal(doc().querySelector('input[type="email"]'), null, "the message is in place of the form");
    assert.equal(doc().querySelector('[role="alert"]')?.textContent ?? "", "", "calm, not an alert");
    assert.deepEqual(logouts, []);

    await click("Anuluj");
    assert.ok(focused() === button("Zmień adres e-mail"), "the focus");
    await click("Zmień adres e-mail");
    assert.ok(doc().querySelector('input[type="email"]'), "asks from the start");
    const again = doc().querySelector<HTMLInputElement>('input[type="email"]')!;
    await React.act(async () => {
      setValue.call(again, "nowa@example.com");
      again.dispatchEvent(new page.win.Event("input", { bubbles: true }));
    });
    await React.act(async () => void again.form!.dispatchEvent(new page.win.Event("submit", { bubbles: true, cancelable: true })));
    await settle();

    const set = t.mock.method(URLSearchParams.prototype, "set");
    const pageSet = t.mock.method(page.win.URLSearchParams.prototype, "set");
    await click("Wyloguj i użyj kodu z maila");
    assert.deepEqual(logouts, ["token"], "the server ends the session too");
    assert.equal(getPanelSession(), undefined);
    assert.deepEqual(
      Object.keys({ ...page.win.sessionStorage }).filter((key) => !key.startsWith("bitsnap-panel-back:")),
      [],
      "no pending change is left",
    );
    assert.equal(navigations, 1);
    assert.ok([...set.mock.calls, ...pageSet.mock.calls].some(({ arguments: [name, value] }) => name === "bs_auth_error" && value === "use_code"));
  });
});
