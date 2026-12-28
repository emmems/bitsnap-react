import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import {
  create,
  fromBinary,
  toBinary,
  type DescMessage,
  type MessageInitShape,
} from "@bufbuild/protobuf";
import { resetTracker } from "@/src/analytics/core";
import { collector, setupReactPage, TEST_KEY } from "@/src/analytics/react-testing";
import {
  FailureMessage,
  GetLoginBrandingRequestSchema,
  GetLoginBrandingResponseSchema,
  UserPanelLoginResponseSchema,
  UserPanelLoginWithCodeResponseSchema,
  UserPanelLoginWithProviderRequestSchema,
} from "../../gen/proto/public/v1/public_api_pb";
import { resetPanelOriginCache } from "../../captcha/panel-origin.ts";
import { setPanelConfig } from "../config.ts";
import { resolvePanelLoginTexts } from "../login-texts.ts";
import { panelEmailKey, panelSessionKey } from "../session-storage.ts";

const page = setupReactPage("https://shop.example.test/panel/login");
const texts = resolvePanelLoginTexts("pl");
const PANEL = "https://konto.example.test";
const SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15";

let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let hydrateRoot: typeof import("react-dom/client").hydrateRoot;
let renderToString: typeof import("react-dom/server").renderToString;
let PanelProvider: typeof import("../PanelProvider.tsx").PanelProvider;
let PanelLogin: typeof import("../components/PanelLogin.tsx").PanelLogin;

before(async () => {
  React = await import("react");
  ({ createRoot, hydrateRoot } = await import("react-dom/client"));
  ({ renderToString } = await import("react-dom/server"));
  ({ PanelProvider } = await import("../PanelProvider.tsx"));
  ({ PanelLogin } = await import("../components/PanelLogin.tsx"));
});

const roots: Array<{ unmount: () => void }> = [];
const originalError = console.error;
const originalWarn = console.warn;

/** `null`: a server that does not know `GetLoginBranding`. */
let branding: MessageInitShape<typeof GetLoginBrandingResponseSchema> | null;
let panelOrigin: string;
let signIn:
  | MessageInitShape<typeof UserPanelLoginWithCodeResponseSchema>
  | "unimplemented"
  | "offline";
/** Holds the answer of `UserPanelLoginWithProvider` back until it is called. */
let hold: Promise<void> | undefined;
/** The same for `GetLoginBranding`. */
let holdBranding: Promise<void> | undefined;
let brandingRequests: string[];
let signIns: Array<{ code: string; verifier: string }>;
/** Attempts to leave or reload the page, which jsdom only reports. */
let navigations = 0;
let codeRequests = 0;
page.dom.virtualConsole.on("jsdomError", (error: Error) => {
  if (/navigation/i.test(error.message)) navigations += 1;
});

function proto<T extends DescMessage>(schema: T, init: MessageInitShape<T>) {
  return new Response(toBinary(schema, create(schema, init)) as BodyInit, {
    status: 200,
    headers: { "Content-Type": "application/proto" },
  });
}
const unimplemented = () =>
  new Response(JSON.stringify({ code: "unimplemented", message: "unknown method" }), {
    status: 501,
    headers: { "Content-Type": "application/json" },
  });

const goTo = (path: string) => page.win.history.replaceState(null, "", path);
const address = () => page.win.location.href.slice(page.win.location.origin.length);
const setUserAgent = (value: string) =>
  Object.defineProperty(page.win.navigator, "userAgent", { value, configurable: true });

beforeEach(() => {
  resetTracker();
  resetPanelOriginCache();
  setPanelConfig({ projectID: TEST_KEY, host: undefined });
  page.win.localStorage.clear();
  page.win.sessionStorage.clear();
  goTo("/panel/login");
  setUserAgent(SAFARI);
  branding = { name: "Herbata", loginProviders: ["google", "apple", "facebook"] };
  panelOrigin = PANEL;
  signIn = { result: { case: "accessToken", value: "social-token" }, email: "jan@gmail.com" };
  hold = undefined;
  holdBranding = undefined;
  brandingRequests = [];
  signIns = [];
  navigations = 0;
  codeRequests = 0;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/panel-origin")) return Response.json({ panelOrigin });
    if (url.endsWith("/GetLoginBranding")) {
      brandingRequests.push(fromBinary(GetLoginBrandingRequestSchema, init!.body as Uint8Array).projectId);
      await holdBranding;
      return branding ? proto(GetLoginBrandingResponseSchema, branding) : unimplemented();
    }
    if (url.endsWith("/UserPanelLoginWithProvider")) {
      const { code, verifier } = fromBinary(UserPanelLoginWithProviderRequestSchema, init!.body as Uint8Array);
      signIns.push({ code, verifier });
      await hold;
      if (signIn === "offline") throw new TypeError("Failed to fetch");
      return signIn === "unimplemented" ? unimplemented() : proto(UserPanelLoginWithCodeResponseSchema, signIn);
    }
    if (url.endsWith("/UserPanelLogin")) {
      codeRequests += 1;
      return proto(UserPanelLoginResponseSchema, { result: { case: "success", value: { retryIn: 60 } } });
    }
    return new Response(null, { status: 202 });
  }) as typeof fetch;
  console.error = () => {};
  console.warn = () => {};
});

afterEach(async () => {
  console.error = originalError;
  console.warn = originalWarn;
  await React.act(async () => roots.splice(0).forEach((root) => root.unmount()));
  page.win.document.body.innerHTML = "";
  resetTracker();
});

const settle = (ms = 40) =>
  React.act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const doc = () => page.win.document;
const links = () => Array.from(doc().querySelectorAll<HTMLAnchorElement>('a[href*="/panel/login/social/"]'));
const names = () => links().map((link) => link.getAttribute("aria-label"));
/** The space for the links, above the form or (without links) above the logo. */
const rooms = () => Array.from(doc().querySelectorAll<HTMLElement>("main .h-22:not([role=status])"));
const follows = (first: Node, second: Node) =>
  (first.compareDocumentPosition(second) & page.win.Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
const heading = () => doc().querySelector("h1")!;
const status = () =>
  Array.from(doc().querySelectorAll("p[role=status]"), (p) => p.textContent).find((text) => text) ?? "";
const emailInput = () => doc().querySelector<HTMLInputElement>('input[type="email"]');
const session = () => page.win.localStorage.getItem(panelSessionKey(TEST_KEY));
const verifiers = () =>
  Object.entries({ ...page.win.localStorage } as Record<string, string>)
    .filter(([key]) => key.startsWith("bitsnap-social-login:"))
    .map(([key, value]) => ({ challenge: key.split(":")[1]!, ...(JSON.parse(value) as { verifier: string; expiresAt: number }) }));

type Props = React.ComponentProps<typeof PanelLogin>;
const tree = (props: Props = {}, strict = false) => {
  const login = (
    <PanelProvider analytics={false}>
      <PanelLogin {...props} />
    </PanelProvider>
  );
  return strict ? <React.StrictMode>{login}</React.StrictMode> : login;
};

async function mount(props: Props = {}, strict = false) {
  const container = doc().createElement("div");
  doc().body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => root.render(tree(props, strict)));
  await settle();
  return root;
}

/** Puts a started sign-in into storage; returns its verifier and the `bs_auth` it comes back with. */
function started(code: string) {
  const verifier = "v".repeat(42) + code.slice(-1);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  page.win.localStorage.setItem(
    `bitsnap-social-login:${challenge}`,
    JSON.stringify({ verifier, expiresAt: Date.now() + 60_000 }),
  );
  return { verifier, auth: `${code}.${challenge.slice(0, 12)}` };
}

function assertCodeFormWorks() {
  assert.ok(emailInput(), "the e-mail form is there");
  assert.equal(emailInput()!.disabled, false);
}

describe("PanelLogin: links to the providers", () => {
  it("shows the server's providers in its order, above the e-mail form", async () => {
    branding = { loginProviders: ["facebook", "google", "apple"] };
    await mount();
    assert.deepEqual(names(), ["Kontynuuj z Facebookiem", "Kontynuuj z Google", "Kontynuuj z Apple"]);
    const html = doc().body.textContent!;
    assert.ok(follows(heading(), links()[0]!), "under the heading");
    assert.ok(follows(links()[2]!, emailInput()!), "above the form");
    assert.ok(html.indexOf(texts.socialDivider) < html.indexOf(texts.emailLabel, html.indexOf(texts.socialDivider)));
    assert.ok(html.indexOf(texts.haveCode) < html.indexOf(texts.socialNotice), "the note is at the foot");
    const policy = Array.from(doc().querySelectorAll("a")).find((a) => a.textContent === texts.socialPrivacy)!;
    assert.equal(policy.href, "https://bitsnap.pl/regulations/polityka-prywatnosci");
    assertCodeFormWorks();
  });

  it("shows only the logos, each with its name for screen readers and as a tooltip", async () => {
    await mount();
    for (const link of links()) {
      assert.equal(link.textContent, "");
      assert.equal(link.querySelectorAll("svg[aria-hidden=true]").length, 1);
      assert.equal(link.title, link.getAttribute("aria-label"));
      assert.match(link.className, /\bsize-12\b/);
      assert.match(link.className, /focus-visible:outline-2/);
    }
    assert.equal(new Set(links().map((link) => link.className)).size, 1, "one look");
  });

  it("starts at the panel origin with the project, this page and the challenge of a kept verifier", async () => {
    goTo("/panel/login?utm_source=news&x=1%202#top");
    await mount();
    const [kept, ...others] = verifiers();
    assert.deepEqual(others, []);
    assert.equal(kept!.challenge, createHash("sha256").update(kept!.verifier).digest("base64url"));
    for (const [index, provider] of ["google", "apple", "facebook"].entries()) {
      const link = links()[index]!;
      const url = new URL(link.href);
      assert.equal(url.origin + url.pathname, `${PANEL}/panel/login/social/${provider}`);
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        project_id: TEST_KEY,
        return_to: "https://shop.example.test/panel/login?utm_source=news&x=1%202#top",
        challenge: kept!.challenge,
      });
      assert.equal(link.getAttribute("referrerpolicy"), "origin");
      assert.equal(link.getAttribute("rel"), null);
      assert.equal(link.getAttribute("target"), null);
    }
  });

  it("comes back to the page of a hash router and of WordPress", async () => {
    for (const path of ["/#/panel/login", "/?page_id=12"]) {
      goTo(path);
      const root = await mount();
      assert.equal(new URL(links()[0]!.href).searchParams.get("return_to"), `https://shop.example.test${path}`);
      await React.act(async () => root.unmount());
    }
  });

  it("asks for the providers without a project and without a logo", async () => {
    setPanelConfig({ projectID: "", host: undefined });
    await mount({ showLogo: false });
    assert.deepEqual(brandingRequests, [""]);
    assert.equal(links().length, 3);
    assert.equal(new URL(links()[0]!.href).searchParams.has("project_id"), false);
  });

  it("ignores providers it does not know, and repeated ones", async () => {
    branding = { loginProviders: ["myspace", "google", "google", "__proto__"] };
    await mount();
    assert.deepEqual(names(), ["Kontynuuj z Google"]);
  });

  it("shows and stores nothing with a server that lists none, is older, or has no panel origin", async () => {
    const cases: Array<[string, () => void]> = [
      ["lists none", () => (branding = { name: "Herbata" })],
      ["is older", () => (branding = null)],
    ];
    for (const [name, prepare] of cases) {
      prepare();
      const root = await mount();
      assert.equal(links().length, 0, name);
      assert.deepEqual(verifiers(), [], name);
      assert.doesNotMatch(doc().body.textContent!, /albo kodem z maila|Polityka/, name);
      assert.ok(doc().body.textContent!.includes(texts.description), name);
      assertCodeFormWorks();
      await React.act(async () => root.unmount());
    }
    branding = { loginProviders: ["google"] };
    panelOrigin = "";
    resetPanelOriginCache();
    await mount();
    assert.equal(links().length, 0);
  });

  it("can be switched off, and has English and own texts", async () => {
    const root = await mount({ socialLogin: false, showLogo: false });
    assert.equal(links().length, 0);
    assert.equal(rooms().length, 0, "no room for them");
    assert.deepEqual(brandingRequests, [], "nothing to ask for");
    await React.act(async () => root.unmount());

    await mount({ locale: "en", texts: { socialApple: "Sign in with Apple" } });
    assert.deepEqual(names(), ["Continue with Google", "Sign in with Apple", "Continue with Facebook"]);
    assert.match(doc().body.textContent!, /or with a code from your e-mail/);
  });

  it("is not shown where such a sign-in cannot be finished", async (t) => {
    const cases: Array<[string, () => void]> = [
      ["return_url in the address", () => goTo("/panel/login?return_url=https%3A%2F%2Fkursy.bitsnap.pl%2F")],
      ["return_url that is not allowed", () => goTo("/panel/login?return_url=kurs")],
      ["remembered return_url", () => page.win.sessionStorage.setItem("__return_url", "https://kursy.bitsnap.pl/")],
      ["an address in a parameter", () => goTo("/panel/login?next=%2F%2Fevil.example")],
      ["an address after #", () => goTo("/#/panel/login?next=https://evil.example")],
      ["Instagram", () => setUserAgent("Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/23B85 Instagram 410.0")],
    ];
    for (const [name, prepare] of cases) {
      goTo("/panel/login");
      setUserAgent(SAFARI);
      page.win.sessionStorage.clear();
      prepare();
      const root = await mount();
      assert.equal(links().length, 0, name);
      assert.equal(rooms().length, 0, `${name}: nothing is awaited, so no room`);
      assertCodeFormWorks();
      await React.act(async () => root.unmount());
    }
    goTo("/panel/login");
    setUserAgent(SAFARI);
    page.win.sessionStorage.clear();
    t.mock.getter(page.win, "parent", () => ({}) as Window);
    await mount();
    assert.equal(links().length, 0, "in a frame");
    assertCodeFormWorks();
  });

  it("keeps the login working when storage throws", async (t) => {
    for (const name of ["localStorage", "sessionStorage"] as const) {
      t.mock.getter(page.win, name, () => {
        throw new Error("SecurityError");
      });
    }
    await mount();
    assert.equal(links().length, 0);
    assertCodeFormWorks();
  });

  it("starts the secret's time at the click, and returns to the address of that moment", async () => {
    await mount();
    const [kept] = verifiers();
    page.win.localStorage.clear();
    goTo("/panel/login?tab=2");
    const link = links()[0]!;
    link.addEventListener("click", (event) => event.preventDefault());
    await React.act(async () => link.click());
    const [again] = verifiers();
    assert.equal(again!.verifier, kept!.verifier);
    assert.ok(again!.expiresAt > Date.now() + 34 * 60_000);
    assert.equal(new URL(link.href).searchParams.get("return_to"), "https://shop.example.test/panel/login?tab=2");
  });

  it("lets the start page see this site also when a plugin put noreferrer on the links", async () => {
    await mount();
    const spoil = (link: HTMLAnchorElement) => {
      link.rel = "noopener noreferrer nofollow";
      link.referrerPolicy = "no-referrer";
    };
    const link = links()[0]!;
    for (const use of ["auxclick", "contextmenu"]) {
      spoil(link);
      await React.act(async () => void link.dispatchEvent(new page.win.MouseEvent(use, { bubbles: true, cancelable: true })));
      assert.equal(link.getAttribute("rel"), null, use);
      assert.equal(link.getAttribute("referrerpolicy"), "origin", use);
    }
    // WebKit remembers `noreferrer` of an element that had it, so a click goes through a new one.
    const clicked: Array<Record<string, string | null>> = [];
    const watch = (event: Event) => {
      const a = event.target as HTMLAnchorElement;
      if (a === link) return;
      event.preventDefault();
      clicked.push({ href: a.href, rel: a.getAttribute("rel"), referrerpolicy: a.getAttribute("referrerpolicy") });
    };
    doc().addEventListener("click", watch);
    for (let round = 1; round <= 2; round += 1) {
      spoil(link);
      await React.act(async () => link.click());
      assert.equal(clicked.length, round);
      assert.deepEqual(clicked.at(-1), { href: link.href, rel: null, referrerpolicy: "origin" });
    }
    doc().removeEventListener("click", watch);
    assert.equal(links().length, 3, "the copy is gone");
    assert.equal(navigations, 0, "only the copy may go");
  });

  it("puts the links above the form also when the answer is late, in the room kept for them", async () => {
    let release = () => {};
    holdBranding = new Promise((resolve) => (release = resolve));
    await mount({ showLogo: false });
    await settle(620);
    page.win.dispatchEvent(new page.win.Event("pointerdown"));
    const [room, ...others] = rooms();
    assert.equal(others.length, 0);
    assert.equal(room!.childElementCount, 0, "empty while the answer is awaited");
    assert.ok(follows(heading(), room!) && follows(room!, emailInput()!));
    const form = emailInput()!;

    release();
    await settle();
    assert.equal(links().length, 3);
    assert.deepEqual(rooms(), [room], "the same room, as high as before");
    assert.ok(room!.contains(links()[0]!) && room!.textContent!.includes(texts.socialDivider));
    assert.equal(emailInput(), form);
    assert.ok(follows(links()[2]!, form));
  });

  it("moves the room above the heading when there are no links after all, so the form stays", async () => {
    const answers: Array<[string, () => void]> = [
      ["no providers", () => (branding = { name: "Herbata" })],
      ["a failure", () => (branding = null)],
      ["no panel origin", () => (panelOrigin = "")],
    ];
    for (const [name, answer] of answers) {
      branding = { loginProviders: ["google"] };
      panelOrigin = PANEL;
      resetPanelOriginCache();
      let release = () => {};
      holdBranding = new Promise((resolve) => (release = resolve));
      answer();
      const root = await mount();
      assert.ok(name === "no panel origin" || follows(heading(), rooms()[0]!), name);
      const space = rooms()[0]!.className.split(" ").filter((part) => /^(h|m[a-z]?|p[a-z]?)-/.test(part));
      release();
      await settle();
      assert.equal(links().length, 0, name);
      assert.equal(rooms().length, 1, name);
      assert.ok(follows(rooms()[0]!, heading()), name);
      for (const part of space) assert.ok(rooms()[0]!.classList.contains(part), `${name}: as much space as before, ${part}`);
      assertCodeFormWorks();
      await React.act(async () => root.unmount());
    }
  });

  it("does not ask when the host page names the providers, and leaves no room when there are none", async () => {
    branding = { loginProviders: ["google", "apple", "facebook"] };
    const root = await mount({ showLogo: false, socialProviders: ["apple", "google"] });
    assert.deepEqual(names(), ["Kontynuuj z Apple", "Kontynuuj z Google"]);
    assert.deepEqual(brandingRequests, []);
    await React.act(async () => root.unmount());

    await mount({ showLogo: false, socialProviders: [] });
    assert.equal(links().length, 0);
    assert.equal(rooms().length, 0);
    assert.deepEqual(brandingRequests, []);
    assertCodeFormWorks();
  });

  it("keeps the room in a page that the server had rendered", async () => {
    const container = doc().createElement("div");
    doc().body.appendChild(container);
    container.innerHTML = renderToString(tree());
    assert.equal(rooms().length, 1);
    assert.ok(follows(heading(), rooms()[0]!));
    // Impossible on this page, but the buyer has already seen the room.
    goTo("/panel/login?return_url=kurs");
    await React.act(async () => void roots.push(hydrateRoot(container, tree())));
    await settle();
    assert.equal(rooms().length, 1);
    assert.ok(follows(rooms()[0]!, heading()));

    goTo("/panel/login");
    await React.act(async () => void page.win.dispatchEvent(new page.win.Event("popstate")));
    await settle();
    assert.ok(follows(links()[2]!, emailInput()!));
  });

  it("renders no links on the server", () => {
    const html = renderToString(tree());
    assert.match(html, /type="email"/);
    assert.doesNotMatch(html, /login\/social|Kontynuuj z|albo kodem/);
  });
});

describe("PanelLogin: back from a provider", () => {
  it("cleans the address at once, signs in and refreshes", async () => {
    const { verifier, auth } = started("codeA");
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    const state = { idx: 3, key: "router" };
    page.win.history.replaceState(state, "", `/?page_id=12&bs_auth=${auth}&utm_source=a%20b#/panel/login`);
    await mount();
    assert.equal(address(), "/?page_id=12&utm_source=a%20b#/panel/login");
    assert.deepEqual(page.win.history.state, state, "the router's state stays");
    assert.deepEqual(signIns, [{ code: "codeA", verifier }], "the part before the dot, and the verifier");
    assert.equal(status(), texts.socialSigningIn);
    assert.equal(links().length, 0, "no second start meanwhile");
    assert.equal(rooms().length, 1, "their room stays: they come back if it fails");
    assertCodeFormWorks();
    assert.equal(session(), null);

    release();
    await settle(160);
    assert.equal(session(), "social-token");
    assert.equal(page.win.localStorage.getItem(panelEmailKey(TEST_KEY)), "jan@gmail.com");
    assert.deepEqual(verifiers(), [], "the verifier is used up");
    assert.equal(navigations, 1, "one refresh");
  });

  it("uses a code once in StrictMode and after a remount", async () => {
    const { auth } = started("codeB");
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    goTo(`/panel/login?bs_auth=${auth}`);
    const root = await mount({}, true);
    await React.act(async () => root.unmount());
    await mount({}, true);
    assert.equal(signIns.length, 1);
    assert.equal(status(), texts.socialSigningIn);
    release();
    await settle(160);
    assert.equal(signIns.length, 1);
    assert.equal(session(), "social-token");
    assert.equal(navigations, 1);
  });

  it("saves the session also when the login page is gone before the answer", async () => {
    const { auth } = started("codeC");
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    goTo(`/panel/login?bs_auth=${auth}`);
    const root = await mount();
    await React.act(async () => root.unmount());
    release();
    await settle();
    assert.equal(session(), "social-token");
    assert.equal(navigations, 0);
    await mount();
    await settle(120);
    assert.equal(navigations, 1);
    assert.equal(signIns.length, 1);
  });

  it("forgets a remembered return address and never hands it the token", async (t) => {
    const { auth } = started("codeD");
    page.win.sessionStorage.setItem("__return_url", "https://kursy.bitsnap.pl/lekcja");
    goTo(`/panel/login?bs_auth=${auth}`);
    const set = t.mock.method(page.win.URLSearchParams.prototype, "set");
    const nodeSet = t.mock.method(URLSearchParams.prototype, "set");
    await mount();
    await settle(160);
    assert.equal(session(), "social-token");
    assert.equal(page.win.sessionStorage.getItem("__return_url"), null);
    assert.equal(navigations, 1);
    const written = [...set.mock.calls, ...nodeSet.mock.calls].map((call) => call.arguments[0]);
    assert.ok(!written.includes("accessToken"), "no address with the token was built");
  });

  it("waits for the new sign-in before it leaves the page of a buyer who is signed in", async () => {
    const { auth } = started("codeE");
    page.win.localStorage.setItem(panelSessionKey(TEST_KEY), "old-token");
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    goTo(`/panel/login?bs_auth=${auth}`);
    await mount();
    assert.equal(navigations, 0);
    release();
    await settle(160);
    assert.equal(session(), "social-token");
    assert.equal(navigations, 1);
  });

  it("goes on with the older session when the new sign-in fails", async () => {
    signIn = { result: { case: "failure", value: FailureMessage.UNAUTHORIZED } };
    page.win.localStorage.setItem(panelSessionKey(TEST_KEY), "old-token");
    goTo("/panel/login?bs_auth=codeF.AAAAAAAAAAAA");
    await mount();
    assert.equal(session(), "old-token");
    assert.equal(navigations, 1);
  });

  it("sends the code without a verifier when this browser has none, or another one", async () => {
    signIn = { result: { case: "failure", value: FailureMessage.UNAUTHORIZED } };
    started("other");
    for (const [auth, code] of [
      ["codeG.AAAAAAAAAAAA", "codeG"],
      ["codeH", "codeH"],
      ["codeI.", "codeI"],
    ]) {
      goTo(`/panel/login?bs_auth=${auth}`);
      const root = await mount();
      assert.deepEqual(signIns.pop(), { code, verifier: "" });
      assert.equal(status(), texts.socialFailed);
      assert.equal(address(), "/panel/login");
      assertCodeFormWorks();
      assert.equal(links().length, 3, "another try is possible");
      await React.act(async () => root.unmount());
    }
    assert.equal(session(), null);
    assert.equal(navigations, 0);
  });

  it("uses the code up when the secret has expired, and offers a new start", async () => {
    signIn = { result: { case: "failure", value: FailureMessage.UNAUTHORIZED } };
    const { verifier, auth } = started("codeL");
    const [{ challenge }] = verifiers() as [{ challenge: string }];
    page.win.localStorage.setItem(
      `bitsnap-social-login:${challenge}`,
      JSON.stringify({ verifier, expiresAt: Date.now() - 1 }),
    );
    goTo(`/panel/login?bs_auth=${auth}`);
    await mount();
    assert.deepEqual(signIns, [{ code: "codeL", verifier: "" }], "the server uses the code up");
    assert.equal(address(), "/panel/login");
    assert.equal(status(), texts.socialFailed);
    assert.equal(session(), null);
    assert.equal(navigations, 0);
    assertCodeFormWorks();
    const [fresh, ...others] = verifiers();
    assert.deepEqual(others, [], "the expired secret is gone");
    assert.notEqual(fresh!.verifier, verifier);
    assert.equal(new URL(links()[0]!.href).searchParams.get("challenge"), fresh!.challenge);
  });

  it("keeps a buyer who is signed in when the way back brings an error", async () => {
    for (const label of ["use_code", "cancelled", "failed"]) {
      navigations = 0;
      page.win.localStorage.setItem(panelSessionKey(TEST_KEY), "old-token");
      goTo(`/panel/login?bs_auth_error=${label}`);
      let root = await mount();
      assert.equal(navigations, 1, "on to the panel");
      assert.equal(address(), "/panel/login", "without the label");
      await React.act(async () => root.unmount());

      navigations = 0;
      goTo(`/?page_id=12&bs_auth_error=${label}`);
      root = await mount();
      await settle(120);
      assert.equal(navigations, 0);
      assert.equal(address(), "/?page_id=12");
      assert.match(doc().body.textContent!, new RegExp(texts.signedInTitle));
      assert.equal(emailInput(), null);
      assert.equal(session(), "old-token");
      await React.act(async () => root.unmount());
    }
    assert.deepEqual(signIns, []);
  });

  it("signs in once with two login pages on one page, and both say what went wrong", async () => {
    const Two = ({ onEvent }: { onEvent?: ReturnType<typeof collector>["onEvent"] }) => (
      <>
        {[1, 2].map((key) => (
          <PanelProvider key={key} analytics={onEvent ? { onEvent } : false}>
            <PanelLogin analytics={onEvent ? { onEvent } : false} />
          </PanelProvider>
        ))}
      </>
    );
    const mountTwo = async (onEvent?: ReturnType<typeof collector>["onEvent"]) => {
      const container = doc().createElement("div");
      doc().body.appendChild(container);
      const root = createRoot(container);
      roots.push(root);
      await React.act(async () => root.render(<Two onEvent={onEvent} />));
      await settle();
      return root;
    };
    goTo("/panel/login?bs_auth_error=cancelled");
    const first = await mountTwo();
    const said = Array.from(doc().querySelectorAll("p[role=status]"), (p) => p.textContent);
    assert.equal(said.filter((text) => text === texts.socialCancelled).length, 2);
    await React.act(async () => first.unmount());

    const { events } = collector();
    const { verifier, auth } = started("codeM");
    goTo(`/panel/login?bs_auth=${auth}`);
    await mountTwo((event) => void events.push(event));
    await settle(160);
    assert.deepEqual(signIns, [{ code: "codeM", verifier }]);
    assert.equal(session(), "social-token");
    assert.equal(events.filter((event) => event.event === "panel_login").length, 1, "one sign-in");
    assert.ok(navigations >= 1);
  });

  it("saves the session for the project the page has now, not the one it had at first", async () => {
    let release = () => {};
    hold = new Promise((resolve) => (release = resolve));
    setPanelConfig({ projectID: "" });
    goTo(`/panel/login?bs_auth=${started("codeN").auth}`);
    const root = await mount();
    assert.equal(signIns.length, 1);
    setPanelConfig({ projectID: TEST_KEY });
    await React.act(async () => root.render(tree()));
    release();
    await settle(160);
    assert.equal(signIns.length, 1);
    assert.equal(session(), "social-token");
    assert.equal(page.win.localStorage.getItem(panelSessionKey("")), null);
    assert.equal(navigations, 1);
  });

  it("uses the code up when storage throws, and stays usable", async (t) => {
    t.mock.getter(page.win, "localStorage", () => {
      throw new Error("SecurityError");
    });
    signIn = { result: { case: "failure", value: FailureMessage.UNAUTHORIZED } };
    goTo("/panel/login?bs_auth=codeJ.AAAAAAAAAAAA");
    await mount();
    assert.deepEqual(signIns, [{ code: "codeJ", verifier: "" }]);
    assert.equal(status(), texts.socialFailed);
    assertCodeFormWorks();
  });

  it("says calmly that it did not work, offline and with a server without the method", async () => {
    for (const [index, answer] of (["offline", "unimplemented"] as const).entries()) {
      signIn = answer;
      goTo(`/panel/login?bs_auth=${started(`codeK${index}`).auth}`);
      const root = await mount();
      assert.equal(status(), texts.socialFailed, answer);
      assertCodeFormWorks();
      await React.act(async () => root.unmount());
    }
  });

  it("does not ask the server about something that is no code", async () => {
    goTo("/panel/login?bs_auth=%3Cscript%3E.x");
    await mount();
    assert.deepEqual(signIns, []);
    assert.equal(status(), texts.socialFailed);
    assert.doesNotMatch(address(), /bs_auth/);
  });

  it("has a message for each error label, also in StrictMode, and cleans the address", async () => {
    const cases: Array<[string, string]> = [
      ["use_code", texts.socialUseCode],
      ["cancelled", texts.socialCancelled],
      ["failed", texts.socialFailed],
      ["Wpisz%20haslo%20na%20evil.example", texts.socialFailed],
    ];
    for (const strict of [false, true]) {
      for (const [label, expected] of cases) {
        goTo(`/panel/login?a=1&bs_auth_error=${label}#x`);
        const root = await mount({}, strict);
        assert.equal(status(), expected, label);
        assert.equal(address(), "/panel/login?a=1#x");
        assert.equal(doc().querySelector('[role="alert"]')!.textContent, "", "calm, not an alert");
        assertCodeFormWorks();
        assert.equal(links().length, 3);
        assert.ok(doc().activeElement === emailInput(), "ready for the address");
        await React.act(async () => root.unmount());
      }
    }
    assert.deepEqual(signIns, []);
    await mount();
    assert.equal(status(), "", "said once");
  });

  it("takes the message and the links away once the code from the e-mail is on its way", async () => {
    // The security check answers from a frame that jsdom does not load.
    goTo("/panel/login?bs_auth_error=cancelled");
    await mount();
    const input = emailInput()!;
    const setValue = Object.getOwnPropertyDescriptor(page.win.HTMLInputElement.prototype, "value")!.set!;
    await React.act(async () => {
      setValue.call(input, "jan@example.com");
      input.dispatchEvent(new page.win.Event("input", { bubbles: true }));
    });
    await React.act(async () => void input.form!.dispatchEvent(new page.win.Event("submit", { bubbles: true, cancelable: true })));
    await settle();
    const frame = doc().querySelector("iframe")!;
    await React.act(async () => {
      page.win.dispatchEvent(
        new page.win.MessageEvent("message", {
          origin: PANEL,
          source: frame.contentWindow,
          data: { type: "bitsnap:turnstile", action: "panel_login", disabled: true },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    assert.equal(codeRequests, 1);
    assert.ok(doc().querySelector("#verify-code"), "on the code step");
    assert.equal(links().length, 0);
    assert.doesNotMatch(doc().body.textContent!, /zostało przerwane|albo kodem/);
  });
});
