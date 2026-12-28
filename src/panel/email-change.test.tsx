import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { create, fromBinary, toBinary, type DescMessage, type MessageInitShape } from "@bufbuild/protobuf";
import { setupReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import {
  FailureMessage,
  UserPanelConfirmEmailChangeRequestSchema,
  UserPanelConfirmEmailChangeResponseSchema,
  UserPanelRequestEmailChangeRequestSchema,
  UserPanelRequestEmailChangeResponseSchema,
} from "../gen/proto/public/v1/public_api_pb";
import { setLocale } from "../components/checkout/locale";
import { resetPanelOriginCache } from "../captcha/panel-origin.ts";
import { setPanelConfig } from "./config.ts";
import { emailChangeFailureKind } from "./login-adapter.ts";
import { clearPendingEmailChanges, emailChangePendingKey, hasPendingEmailChange } from "./email-change-pending.ts";
import { getPanelEmail, getPanelSession, savePanelSession } from "./session-storage.ts";

/** The pending change of the signed-in account (anna@example.com) on the default host. */
const PENDING_KEY = "bitsnap-login-pending:email-change::anna%40example.com";

const page = setupReactPage("https://konto.bitsnap.pl/panel?state=%22profile%22");

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let PanelProvider: typeof import("./PanelProvider.tsx").PanelProvider;
let PanelProfile: typeof import("./components/PanelProfile.tsx").default;

before(async () => {
  React = await import("react");
  createRoot = (await import("react-dom/client")).createRoot;
  ({ PanelProvider } = await import("./PanelProvider.tsx"));
  PanelProfile = (await import("./components/PanelProfile.tsx")).default;
});

type RequestResult = MessageInitShape<typeof UserPanelRequestEmailChangeResponseSchema>["result"];
type ConfirmResult = MessageInitShape<typeof UserPanelConfirmEmailChangeResponseSchema>["result"];

let codeSignIns = 0;
let requestResult: RequestResult;
let confirmResult: ConfirmResult;
let requests: Array<ReturnType<typeof readRequest>>;
let confirms: Array<ReturnType<typeof readConfirm>>;
const roots: Array<{ unmount: () => void }> = [];
const originalError = console.error;
const originalWarn = console.warn;

const readRequest = (body: Uint8Array) => fromBinary(UserPanelRequestEmailChangeRequestSchema, body);
const readConfirm = (body: Uint8Array) => fromBinary(UserPanelConfirmEmailChangeRequestSchema, body);

function proto<T extends DescMessage>(schema: T, init: MessageInitShape<T>) {
  return new Response(toBinary(schema, create(schema, init)) as BodyInit, {
    status: 200,
    headers: { "Content-Type": "application/proto" },
  });
}

beforeEach(() => {
  setLocale("pl");
  setPanelConfig({ projectID: undefined, host: undefined });
  page.win.localStorage.clear();
  page.win.sessionStorage.clear();
  savePanelSession(undefined, "old-token", "anna@example.com");
  resetPanelOriginCache();
  codeSignIns = 0;
  requests = [];
  confirms = [];
  requestResult = { case: "success", value: { retryIn: 60, challengeId: "41" } };
  confirmResult = { case: "success", value: { accessToken: "new-token", email: "anna.nowa@example.com" } };
  globalThis.fetch = (async (input: string | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.endsWith("/api/panel-origin")) {
      return new Response(JSON.stringify({ panelOrigin: "https://konto.bitsnap.pl" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const body = new Uint8Array(await new Response(init?.body as BodyInit).arrayBuffer());
    if (url.endsWith("/UserPanelRequestEmailChange")) {
      requests.push(readRequest(body));
      return proto(UserPanelRequestEmailChangeResponseSchema, { result: requestResult });
    }
    if (url.endsWith("/UserPanelConfirmEmailChange")) {
      confirms.push(readConfirm(body));
      return proto(UserPanelConfirmEmailChangeResponseSchema, { result: confirmResult });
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
  page.win.localStorage.clear();
  page.win.sessionStorage.clear();
});

const settle = (ms = 40) => React.act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const doc = () => page.win.document;
const alertText = () => doc().querySelector('[role="alert"]')?.textContent ?? "";
const button = (label: string) =>
  Array.from(doc().querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.trim() === label);
const emailInput = () => doc().querySelector<HTMLInputElement>('input[type="email"]');
const codeInput = () => doc().querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]');

async function mount(email: string | null = "anna@example.com") {
  const container = doc().createElement("div");
  doc().body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () =>
    root.render(
      <PanelProvider analytics={false}>
        <PanelProfile email={email} logout={() => {}} signInWithCode={() => void (codeSignIns += 1)} />
      </PanelProvider>,
    ),
  );
  await settle();
  return container;
}

async function type(input: HTMLInputElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(page.win.HTMLInputElement.prototype, "value")!.set!;
  await React.act(async () => {
    setValue.call(input, value);
    input.dispatchEvent(new page.win.Event("input", { bubbles: true }));
  });
}

const click = (target: HTMLElement) => React.act(async () => void target.click());
const submit = (form: HTMLFormElement) =>
  React.act(async () => void form.dispatchEvent(new page.win.Event("submit", { bubbles: true, cancelable: true })));

/** Opens the form and asks for a code to `address`. */
async function requestCode(address = "anna.nowa@example.com") {
  const change = doc().querySelector<HTMLButtonElement>('button[aria-label="Zmień adres e-mail"]');
  assert.ok(change, "the e-mail row offers the change");
  await click(change!);
  await settle();
  await type(emailInput()!, address);
  await submit(doc().querySelector("form")!);
  await settle();
}

async function enterCode(code = "123456") {
  await type(codeInput()!, code);
  await settle();
}

describe("e-mail change failure mapping", () => {
  it("gives the three address answers their own kinds and asks for a new sign-in on UNAUTHORIZED", () => {
    assert.equal(emailChangeFailureKind(FailureMessage.EMAIL_ALREADY_IN_USE), "emailInUse");
    assert.equal(emailChangeFailureKind(FailureMessage.EMAIL_UNCHANGED, "send"), "emailUnchanged");
    assert.equal(emailChangeFailureKind(FailureMessage.EMAIL_ADDRESS_BLOCKED), "emailBlocked");
    assert.equal(emailChangeFailureKind(FailureMessage.UNAUTHORIZED, "send"), "signInAgain");
    assert.equal(emailChangeFailureKind(FailureMessage.UNAUTHORIZED), "signInAgain");
    assert.equal(emailChangeFailureKind(FailureMessage.RATE_LIMITED, "send"), "rateLimited");
    assert.equal(emailChangeFailureKind(FailureMessage.CODE_EXPIRED), "expired");
    assert.equal(emailChangeFailureKind(FailureMessage.INCORRECT_CODE), "wrongCode");
  });
});

describe("PanelProfile: e-mail change", () => {
  it("request, code, success: saves this device's new session and the message for after the reload", async () => {
    await mount();
    await requestCode();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].accessToken, "old-token");
    assert.equal(requests[0].newEmail, "anna.nowa@example.com");
    assert.equal(requests[0].locale, "pl-PL");
    assert.match(doc().body.textContent ?? "", /Wysłaliśmy kod na anna\.nowa@example\.com/);
    assert.match(doc().body.textContent ?? "", /Dostępy, kursy i biblioteka przejdą na nowy adres/);
    assert.ok(page.win.sessionStorage.getItem(PENDING_KEY), "pending step under its own key");
    assert.equal(page.win.sessionStorage.getItem("bitsnap-login-pending:panel::"), null, "never the login's key");

    await enterCode("012345");
    assert.equal(confirms.length, 1);
    assert.deepEqual(
      { accessToken: confirms[0].accessToken, challengeId: confirms[0].challengeId, code: confirms[0].code },
      { accessToken: "old-token", challengeId: "41", code: 12345 },
    );
    assert.equal(getPanelSession(), "new-token");
    assert.equal(getPanelEmail(), "anna.nowa@example.com");
    assert.equal(page.win.sessionStorage.getItem("bitsnap-panel-email-changed"), "anna.nowa@example.com");
    assert.equal(page.win.sessionStorage.getItem(PENDING_KEY), null);
  });

  it("shows the success message once after the reload", async () => {
    page.win.sessionStorage.setItem("bitsnap-panel-email-changed", "anna.nowa@example.com");
    await mount("anna.nowa@example.com");
    assert.match(
      doc().querySelector('[role="status"]')?.textContent ?? "",
      /Adres zmieniony\. Zalogowaliśmy Cię adresem anna\.nowa@example\.com\./,
    );
    assert.equal(page.win.sessionStorage.getItem("bitsnap-panel-email-changed"), null);
  });

  it("a wrong code keeps the code step and says so", async () => {
    confirmResult = { case: "failure", value: FailureMessage.INCORRECT_CODE };
    await mount();
    await requestCode();
    await enterCode();
    assert.equal(alertText(), "Nieprawidłowy kod. Spróbuj jeszcze raz.");
    assert.ok(codeInput(), "still on the code step");
    assert.equal(codeInput()!.value, "");
    assert.equal(getPanelSession(), "old-token");
  });

  it("a throttled request says when to try again and stays on step 1", async () => {
    requestResult = { case: "failure", value: FailureMessage.RATE_LIMITED };
    await mount();
    await requestCode();
    assert.match(alertText(), /^Zbyt wiele prób\. Spróbuj ponownie za 60 s\.$/);
    assert.ok(emailInput(), "still on the address step");
    assert.equal(codeInput(), null);
  });

  it("CODE_EXPIRED goes back to step 1 with the typed address kept", async () => {
    confirmResult = { case: "failure", value: FailureMessage.CODE_EXPIRED };
    await mount();
    await requestCode();
    await enterCode();
    assert.equal(codeInput(), null, "left the code step");
    assert.equal(emailInput()?.value, "anna.nowa@example.com");
    assert.equal(alertText(), "Kod wygasł. Wyślij nowy kod.");
    assert.equal(page.win.sessionStorage.getItem(PENDING_KEY), null);
  });

  it("an address already in use is reported after the code, back on step 1", async () => {
    confirmResult = { case: "failure", value: FailureMessage.EMAIL_ALREADY_IN_USE };
    await mount();
    await requestCode();
    await enterCode();
    assert.equal(codeInput(), null);
    assert.match(alertText(), /Ten adres jest już przypisany do innego konta/);
    assert.equal(emailInput()?.getAttribute("aria-invalid"), "true");
  });

  it("the own address is refused at request", async () => {
    requestResult = { case: "failure", value: FailureMessage.EMAIL_UNCHANGED };
    await mount();
    await requestCode("anna@example.com");
    assert.equal(alertText(), "To Twój obecny adres.");
  });

  it("a refused session offers a new sign-in", async () => {
    requestResult = { case: "failure", value: FailureMessage.UNAUTHORIZED };
    await mount();
    await requestCode();
    assert.match(alertText(), /zaloguj się ponownie/);
    assert.ok(button("Zaloguj się ponownie"));
  });

  it("a session through a connected account is sent to the code, also when it is refused at the confirmation", async () => {
    confirmResult = { case: "failure", value: FailureMessage.EMAIL_CODE_REQUIRED };
    await mount();
    await requestCode();
    await enterCode();
    assert.match(doc().activeElement?.textContent ?? "", /^Zaloguj się kodem z maila, żeby to zrobić\./);
    assert.equal(codeInput(), null);
    assert.equal(alertText(), "");
    await click(button("Wyloguj i użyj kodu z maila")!);
    assert.equal(codeSignIns, 1);
  });

  it("when the change stands but no session came back, this device signs in again", async () => {
    confirmResult = { case: "failure", value: FailureMessage.GENERATE_ACCESS_TOKEN_FAILED };
    await mount();
    await requestCode();
    await enterCode();
    assert.match(doc().body.textContent ?? "", /Adres zmieniony na anna\.nowa@example\.com\. Zaloguj się nowym adresem\./);
    assert.equal(getPanelSession(), undefined, "the revoked session is dropped");
    assert.ok(button("Zaloguj się"));
  });

  it("Anuluj closes the form and gives the focus back to the change button", async () => {
    await mount();
    const change = doc().querySelector<HTMLButtonElement>('button[aria-label="Zmień adres e-mail"]')!;
    await click(change);
    await settle();
    assert.ok(emailInput());
    await click(button("Anuluj")!);
    assert.equal(emailInput(), null);
    const again = doc().querySelector<HTMLButtonElement>('button[aria-label="Zmień adres e-mail"]');
    assert.equal(doc().activeElement, again);
    assert.equal(requests.length, 0);
  });

  it("a pending change belongs to its account: another buyer on this tab never sees it", async () => {
    await mount();
    await requestCode();
    assert.ok(codeInput(), "anna is on the code step");
    assert.equal(emailChangePendingKey(undefined, " Anna@Example.com "), PENDING_KEY);
    await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
    doc().body.innerHTML = "";

    // Anna comes back: the code step is restored.
    await mount();
    assert.ok(codeInput(), "restored for the same account");
    await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
    doc().body.innerHTML = "";

    // Someone else signs in on this tab: no code step, no address of anna's.
    savePanelSession(undefined, "other-token", "jan@example.com");
    await mount("jan@example.com");
    assert.equal(codeInput(), null);
    assert.equal(emailInput(), null);
    assert.doesNotMatch(doc().body.textContent ?? "", /anna\.nowa@example\.com/);
  });

  it("logout drops every pending change of this host and nothing else", () => {
    page.win.sessionStorage.setItem(PENDING_KEY, JSON.stringify({ email: "anna.nowa@example.com", resendAt: 0, sentAt: Date.now() }));
    page.win.sessionStorage.setItem(emailChangePendingKey(undefined, "jan@example.com"), "{}");
    page.win.sessionStorage.setItem(emailChangePendingKey("https://other.example", "anna@example.com"), "{}");
    page.win.sessionStorage.setItem("bitsnap-login-pending:panel::", "{}");
    assert.ok(hasPendingEmailChange(undefined, "anna@example.com"));

    clearPendingEmailChanges(undefined);
    assert.equal(page.win.sessionStorage.getItem(PENDING_KEY), null);
    assert.equal(page.win.sessionStorage.getItem(emailChangePendingKey(undefined, "jan@example.com")), null);
    assert.ok(page.win.sessionStorage.getItem(emailChangePendingKey("https://other.example", "anna@example.com")));
    assert.ok(page.win.sessionStorage.getItem("bitsnap-login-pending:panel::"));
  });

  it("a shop panel shows no change button, only a link to the account", async () => {
    setPanelConfig({ projectID: TEST_KEY, host: undefined });
    savePanelSession(TEST_KEY, "shop-token", "anna@example.com");
    const container = await mount();
    await settle();
    assert.equal(container.querySelector('button[aria-label="Zmień adres e-mail"]'), null);
    assert.equal(button("Zmień"), undefined);
    const link = container.querySelector<HTMLAnchorElement>('a[href="https://konto.bitsnap.pl/panel"]');
    assert.ok(link, container.innerHTML);
    assert.equal(link!.textContent, "konto.bitsnap.pl");
  });
});
