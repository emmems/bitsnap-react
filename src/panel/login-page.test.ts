import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { setupReactPage } from "@/src/analytics/react-testing";
import { openLoginPage, pageAfterLogin } from "./login-page.ts";

const page = setupReactPage("https://shop.example.test/");
const ORIGIN = "https://shop.example.test";
const at = (path: string) => page.win.history.replaceState(null, "", path);
/** The page opened by `openLoginPage`: jsdom changes the address only within a page. */
const sendToLogin = (from: string, loginURL: string, projectID = "shop-a") => {
  at(from);
  openLoginPage(loginURL, projectID);
  at(loginURL);
};
const shop = { projectID: "shop-a" };

describe("the page after a sign-in", () => {
  beforeEach(() => page.win.sessionStorage.clear());

  it("is the address without 'login', as it always was", () => {
    for (const path of [
      "/panel/login",
      "/panel/demo/login",
      "/shop/moje-konto/login",
      "/login",
      "/login/",
      "/panel/login?utm_source=news&next=login#top",
      "/konto?view=login",
      "/#/panel/login",
      "/?page_id=12#login",
      "/panel-login/",
      "/login.html",
    ]) {
      at(path);
      assert.equal(pageAfterLogin(shop), `${ORIGIN}${path}`.replaceAll("login", ""), path);
    }
  });

  it("is none when the address has no 'login' and nothing else is known", () => {
    for (const path of ["/", "/?page_id=12", "/moje-konto/logowanie", "/#/logowanie", "/Login"]) {
      at(path);
      assert.equal(pageAfterLogin(shop), undefined, path);
    }
  });

  it("never changes the host name", () => {
    const location = { origin: "https://login.example.test", href: "https://login.example.test/panel/login" };
    const globals = globalThis as { window: unknown };
    const saved = globals.window;
    globals.window = { location, sessionStorage: page.win.sessionStorage };
    try {
      assert.equal(pageAfterLogin(shop), "https://login.example.test/panel/");
      location.href = "https://login.example.test/konto";
      assert.equal(pageAfterLogin(shop), undefined);
    } finally {
      globals.window = saved;
    }
  });

  it("is the page of the panel that sent the buyer here, once", () => {
    sendToLogin("/?page_id=7&state=%22orders%22#zakupy", "/?page_id=12");
    assert.equal(pageAfterLogin(shop), `${ORIGIN}/?page_id=7&state=%22orders%22#zakupy`);
    assert.equal(pageAfterLogin(shop), undefined, "a second time could go round for ever");

    sendToLogin("/konto", "/panel/login");
    assert.equal(pageAfterLogin(shop), `${ORIGIN}/panel/`, "today's answer comes first");
  });

  it("does not take the page of another shop, another site, or this page", () => {
    sendToLogin("/konto", "/logowanie", "shop-b");
    assert.equal(pageAfterLogin(shop), undefined);

    sendToLogin("/konto", "/logowanie");
    const key = Object.keys({ ...page.win.sessionStorage }).find((name) => name.endsWith(":shop-a"))!;
    for (const kept of ["https://evil.example/", "javascript:alert(1)", "x", `${ORIGIN}/logowanie`]) {
      page.win.sessionStorage.setItem(key, kept);
      assert.equal(pageAfterLogin(shop), undefined, kept);
    }
  });

  it("remembers no return_url, and not the login page of a hash router", () => {
    sendToLogin("/konto?return_url=https%3A%2F%2Fkursy.bitsnap.pl%2F&a=1", "/logowanie");
    assert.equal(pageAfterLogin(shop), `${ORIGIN}/konto?a=1`);

    // The hash changes at once, and the panel asks a second time before it is gone.
    at("/#/konto");
    openLoginPage("/#/logowanie", "shop-a");
    assert.equal(page.win.location.hash, "#/logowanie");
    openLoginPage("/#/logowanie", "shop-a");
    assert.equal(pageAfterLogin(shop), `${ORIGIN}/#/konto`);
  });

  it("is setPanelURL before anything else, but not this very page", () => {
    at("/panel/login");
    assert.equal(pageAfterLogin({ ...shop, panelURL: "/moje-konto" }), "/moje-konto");
    at("/moje-konto");
    assert.equal(pageAfterLogin({ ...shop, panelURL: "/moje-konto" }), undefined);
  });

  it("works when the browser blocks storage", (t) => {
    t.mock.getter(page.win, "sessionStorage", () => {
      throw new Error("SecurityError");
    });
    sendToLogin("/konto", "/logowanie");
    assert.equal(pageAfterLogin(shop), undefined);
  });
});
