import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeEach, describe, it } from "node:test";
import { setupReactPage } from "@/src/analytics/react-testing";
import { isInAppBrowser } from "./in-app-browser.ts";
import { codeLoginURL, socialReturnTo, withoutAuthParams } from "./return-to.ts";
import { forgetVerifier, keepChallenge, readyChallenge, verifierOf } from "./verifier.ts";

const page = setupReactPage("https://shop.example.test/panel/login");
const PREFIX = "bitsnap-social-login:";
const entries = () =>
  Array.from({ length: page.win.localStorage.length }, (_, i) => page.win.localStorage.key(i)!).filter((key) =>
    key.startsWith(PREFIX),
  );

describe("return_to", () => {
  const SHOP = "https://herbata.example/panel/login";

  it("is the whole address, with its query and hash as they were written", () => {
    for (const address of [
      SHOP,
      "https://herbata.example/#/panel/login",
      "https://herbata.example/?page_id=12",
      "https://herbata.example/konto?a&b=&c=1%202+3&utm_source=news#/panel/login?tab=1",
      "https://herbata.example/konto?przerwa=10:30&rabat=100%&imie=%C5%BB%C3%B3%C5%82w",
    ]) {
      assert.equal(socialReturnTo(address), address);
    }
  });

  it("leaves out what an earlier way back brought", () => {
    assert.equal(
      socialReturnTo(`${SHOP}?page_id=12&bs_auth=abc.def&x=1#/panel/login`),
      `${SHOP}?page_id=12&x=1#/panel/login`,
    );
    assert.equal(socialReturnTo(`${SHOP}?bs_auth_error=failed`), SHOP);
    assert.equal(withoutAuthParams(`${SHOP}?a=1&%62s_auth=x`), `${SHOP}?a=1`);
    assert.equal(withoutAuthParams(`${SHOP}?a&b=`), `${SHOP}?a&b=`);
  });

  it("the login page asked for the code: any router, and the page takes the label away again", () => {
    const ORIGIN = "https://shop.example.test";
    for (const [loginURL, expected] of [
      ["/panel/login", `${ORIGIN}/panel/login?bs_auth_error=use_code`],
      ["/?page_id=12#/panel/login", `${ORIGIN}/?page_id=12&bs_auth_error=use_code#/panel/login`],
      ["#/login", `${ORIGIN}/panel/login?bs_auth_error=use_code#/login`],
      ["https://konto.example.test/login", "https://konto.example.test/login?bs_auth_error=use_code"],
    ] as const) {
      assert.equal(codeLoginURL(loginURL), expected);
    }
    assert.equal(withoutAuthParams(codeLoginURL("/panel/login")), `${ORIGIN}/panel/login`);
  });

  it("refuses another scheme, a port, credentials and an address over 2000 characters", () => {
    assert.equal(socialReturnTo("http://herbata.example/panel/login"), undefined);
    assert.equal(socialReturnTo("http://localhost/panel/login"), undefined);
    assert.equal(socialReturnTo("https://herbata.example:8443/panel/login"), undefined);
    assert.equal(socialReturnTo("https://jan@herbata.example/panel/login"), undefined);
    assert.equal(socialReturnTo("https://jan:haslo@herbata.example/panel/login"), undefined);
    assert.equal(socialReturnTo("about:blank"), undefined);
    const long = `${SHOP}?x=`;
    assert.ok(socialReturnTo(long.padEnd(2000, "a")));
    assert.equal(socialReturnTo(long.padEnd(2001, "a")), undefined);
  });

  it("refuses a parameter that looks like an address, in the query and in the hash", () => {
    const twice = (value: string) => encodeURIComponent(encodeURIComponent(value));
    for (const value of [
      "https://evil.example",
      "HTTP:evil.example",
      "https:evil.example",
      "myapp://open",
      "//evil.example",
      "\\\\evil.example",
      "/\\evil.example",
      "https%3A%2F%2Fevil.example",
      "%2F%2Fevil.example",
      "%5C%5Cevil.example",
      twice("https://evil.example"),
      twice("//evil.example"),
      "%20//evil.example",
      "ht%09tps://evil.example",
      "%7F//evil.example",
      "%2Fgo%3Fu%3Dhttps%3A%2F%2Fevil.example",
    ]) {
      assert.equal(socialReturnTo(`${SHOP}?a=1&next=${value}`), undefined, `query ${value}`);
      assert.equal(socialReturnTo(`${SHOP}#/panel/login?next=${value}`), undefined, `hash ${value}`);
      assert.equal(socialReturnTo(`${SHOP}#next=${value}`), undefined, `bare hash ${value}`);
      assert.equal(socialReturnTo(`${SHOP}?${value}`), undefined, `no name ${value}`);
    }
  });

  it("refuses what the browser would silently drop from the address", () => {
    for (const address of [
      "https://shop.example/panel?bs%5Fauth\t=x",
      "https://shop.example/panel?bs%5Fauth ",
      " https://shop.example/panel",
      "https://shop.example/pa\nnel",
    ]) {
      assert.equal(socialReturnTo(address), undefined, JSON.stringify(address));
    }
  });

  /**
   * The same file is in Bitsnap, `apps/bitsnap/server/buyer-social-login/__tests__/return-to-examples.json`. When you
   * change it, copy it there and put the new fingerprint into both tests: buttons shown for an address the server refuses
   * send the buyer into an error.
   */
  it("agrees with the server on the shared examples", () => {
    const examples = JSON.parse(
      readFileSync("src/panel/social-login/return-to-examples.json", "utf8"),
    ) as Record<"accepted" | "refused", string[]>;
    assert.equal(
      createHash("sha256").update(JSON.stringify(examples)).digest("hex"),
      "bc3fb375f9e4dec4410ed193d7b8678235641577ef9bf887c7bf48456b42f18e",
      "copy return-to-examples.json to Bitsnap, then update the fingerprint in both tests",
    );
    for (const address of examples.accepted) assert.equal(socialReturnTo(address), address);
    for (const address of examples.refused) assert.equal(socialReturnTo(address), undefined, address);
  });

  it("refuses a login page that was given a return_url, whatever it holds", () => {
    assert.equal(socialReturnTo(`${SHOP}?return_url=/kurs`), undefined);
    assert.equal(socialReturnTo(`${SHOP}?return_url`), undefined);
    assert.equal(socialReturnTo(`${SHOP}#/panel/login?return_url=kurs`), undefined);
  });
});

describe("verifier", () => {
  beforeEach(() => page.win.localStorage.clear());

  it("is 32 random bytes; the challenge is the SHA-256 of its characters", async () => {
    const { verifier, challenge } = (await readyChallenge())!;
    assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
    assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(challenge, createHash("sha256").update(verifier, "ascii").digest("base64url"));
  });

  it("is used again while it is valid: longer than the 30 minutes of a whole sign-in on the server", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    const first = (await readyChallenge())!;
    t.mock.timers.setTime(1_000_000 + 34 * 60_000);
    assert.deepEqual(await readyChallenge(), first);
    assert.equal(verifierOf(first.challenge.slice(0, 12)), first.verifier);

    t.mock.timers.setTime(1_000_000 + 35 * 60_000);
    assert.equal(verifierOf(first.challenge.slice(0, 12)), undefined);
    assert.deepEqual(entries(), [], "the expired entry is gone");
    const second = (await readyChallenge())!;
    assert.notEqual(second.verifier, first.verifier);

    // Clicked long after the page was opened: its time starts again.
    assert.equal(keepChallenge(first), true);
    assert.equal(verifierOf(first.challenge.slice(0, 12)), first.verifier);
  });

  it("removes broken entries and leaves everything else alone", async () => {
    page.win.localStorage.setItem(`${PREFIX}broken`, "{");
    page.win.localStorage.setItem(`${PREFIX}forever`, JSON.stringify({ verifier: "x", expiresAt: Date.now() * 2 }));
    page.win.localStorage.setItem("theirs", "1");
    const { challenge } = (await readyChallenge())!;
    assert.deepEqual(entries(), [PREFIX + challenge]);
    assert.equal(page.win.localStorage.getItem("theirs"), "1");
  });

  it("is found only by all 12 characters, and forgotten on request", async () => {
    const { verifier, challenge } = (await readyChallenge())!;
    for (const short of ["", challenge.slice(0, 11), "AAAAAAAAAAAA", challenge]) {
      assert.equal(verifierOf(short), undefined, short);
    }
    forgetVerifier("another");
    assert.equal(verifierOf(challenge.slice(0, 12)), verifier);
    forgetVerifier(verifier);
    assert.equal(verifierOf(challenge.slice(0, 12)), undefined);
  });

  it("gives nothing, and does not throw, when storage does", async (t) => {
    t.mock.method(page.win.Storage.prototype, "setItem", () => {
      throw new Error("QuotaExceededError");
    });
    assert.equal(await readyChallenge(), undefined);
    t.mock.getter(page.win, "localStorage", () => {
      throw new Error("SecurityError");
    });
    assert.equal(await readyChallenge(), undefined);
    assert.equal(verifierOf("AAAAAAAAAAAA"), undefined);
    forgetVerifier("x");
  });
});

describe("in-app browsers", () => {
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
  const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 9 Build/X; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0 Mobile Safari/537.36";

  it("are recognised", () => {
    for (const agent of [
      `${IPHONE} Mobile/23B85 Instagram 410.0.0.29.70 (iPhone16,1; iOS 19_1; pl_PL)`,
      `${IPHONE} Mobile/23B85 [FBAN/FBIOS;FBAV/530.0.0.41.70;FBBV/1]`,
      `${ANDROID} [FB_IAB/FB4A;FBAV/530.0.0.41.70;]`,
      `${ANDROID} Instagram 410.0.0.29.70 Android`,
      `${IPHONE} Version/19.1 Mobile/15E148 Safari/604.1 [FBAN/MessengerForiOS]`,
      `${IPHONE} Mobile/23B85 musical_ly_41.0.0 BytedanceWebview/d8a21c6`,
      `${IPHONE} Mobile/23B85 LinkedInApp`,
      ANDROID,
      `${IPHONE} Mobile/23B85`,
    ]) {
      assert.equal(isInAppBrowser(agent), true, agent);
    }
  });

  it("are not the browsers people have", () => {
    for (const agent of [
      `${IPHONE} Version/19.1 Mobile/15E148 Safari/604.1`,
      `${IPHONE} CriOS/143.0 Mobile/15E148 Safari/604.1`,
      `${IPHONE} FxiOS/145.0 Mobile/15E148 Safari/605.1.15`,
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0",
    ]) {
      assert.equal(isInAppBrowser(agent), false, agent);
    }
  });
});
