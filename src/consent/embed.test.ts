import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { init, readScriptOptions } from "./embed.ts";
import { clickButton, setupDom, shadowOf, visible, waitForExit } from "./core/testing.ts";

afterEach(() => {
  (globalThis as { window?: Window }).window?.BitsnapConsent?.destroy();
});

describe("consent embed", () => {
  it("reads the data attributes of the script tag", () => {
    const dom = setupDom(
      `<script id="s" src="x" data-project="pk_1" data-theme="dark" data-locale="pl" data-position="bottom-left" data-privacy-url="/p" data-scope="project" data-api-host="https://a.test" data-collect-host="https://c.test" data-gcm="on" data-categories="analytics, marketing" data-reload-on-withdraw="true" data-accent="#123456"></script>`,
    );
    const options = readScriptOptions(dom.window.document.getElementById("s"));
    assert.deepEqual(options, {
      projectKey: "pk_1",
      apiHost: "https://a.test",
      collectHost: "https://c.test",
      privacyPolicyUrl: "/p",
      reloadOnWithdraw: true,
      theme: "dark",
      locale: "pl",
      position: "bottom-left",
      scope: "project",
      gcm: "on",
      categories: { analytics: true, marketing: true, preferences: false },
      config: { accentColor: "#123456" },
    });
  });

  it("reads the dashboard preview attributes", () => {
    const dom = setupDom(
      `<script id="s" data-preview="on" data-title=" Own title " data-description="Own description"></script><script id="t" data-preview="off" data-title=" "></script>`,
    );
    const options = readScriptOptions(dom.window.document.getElementById("s"));
    assert.equal(options.preview, true);
    assert.equal(options.title, "Own title");
    assert.equal(options.description, "Own description");
    const off = readScriptOptions(dom.window.document.getElementById("t"));
    assert.equal(off.preview, undefined);
    assert.equal(off.title, undefined);
  });

  it("ignores invalid values", () => {
    const dom = setupDom(`<script id="s" data-theme="neon" data-position="top"></script>`);
    const options = readScriptOptions(dom.window.document.getElementById("s"));
    assert.equal(options.theme, undefined);
    assert.equal(options.position, undefined);
  });

  it("supports data-position=center", () => {
    const dom = setupDom(`<script id="s" data-position="center"></script>`);
    const options = readScriptOptions(dom.window.document.getElementById("s"));
    assert.equal(options.position, "center");
  });

  it("reads data-equal-buttons only as true or false", () => {
    const dom = setupDom(
      ["true", "false", "", "1", "TRUE", "yes"].map((value) => `<script data-equal-buttons="${value}"></script>`).join(""),
    );
    const read = Array.from(dom.window.document.querySelectorAll("script")).map(
      (script) => readScriptOptions(script).config,
    );
    assert.deepEqual(read, [
      { equalButtons: true },
      { equalButtons: false },
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("lets data-equal-buttons win over the project config, which works without the attribute", async () => {
    const originalFetch = globalThis.fetch;
    try {
      for (const [remote, attribute, reject] of [
        [undefined, "", "btn alt"],
        [true, "", "btn"],
        [true, `data-equal-buttons="false"`, "btn alt"],
        [false, `data-equal-buttons="true"`, "btn"],
        [true, `data-equal-buttons="maybe"`, "btn"],
      ] as const) {
        globalThis.fetch = (async () =>
          Response.json({ enabled: true, config: { version: 1, equalButtons: remote } })) as typeof fetch;
        const dom = setupDom(`<script id="s" data-project="pk_test" data-locale="en" ${attribute}></script>`);
        const api = init(dom.window.document.getElementById("s"))!;
        await api.ready;
        const buttons = Array.from(shadowOf(dom.window.document)!.querySelectorAll(".banner .btn"));
        assert.deepEqual(
          buttons.map((b) => [b.className, b.textContent]),
          [[reject, "Reject all"], ["btn", "Accept all"]],
          `project ${remote}, ${attribute}`,
        );
        api.destroy();
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  describe('data-position="bar"', () => {
    const SHORT = "Krótko o cookies.";
    const FULL = "Pełny opis cookies tej strony.";
    const originalFetch = globalThis.fetch;
    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    /** jsdom lays nothing out: the bar is 60 px high while it is on the screen. */
    async function bar(attributes = "", locale = "pl") {
      globalThis.fetch = (async () =>
        Response.json({
          enabled: true,
          config: { version: 2, position: "center", privacyPolicyUrl: "https://a.test/privacy", texts: { pl: { description: FULL } } },
        })) as typeof fetch;
      const dom = setupDom(
        `<main></main><script id="s" data-project="bitsnap" data-locale="${locale}" data-position="bar" data-short-description="${SHORT}" ${attributes}></script>`,
      );
      const sizes: Array<() => void> = [];
      Object.assign(dom.window, {
        ResizeObserver: class {
          constructor(changed: () => void) {
            sizes.push(changed);
          }
          observe() {}
        },
      });
      Object.defineProperty(dom.window.HTMLElement.prototype, "offsetHeight", {
        get(this: HTMLElement) {
          return this.hidden ? 0 : 60;
        },
      });
      const doc = dom.window.document;
      const api = init(doc.getElementById("s"))!;
      await api.ready;
      const shadow = shadowOf(doc)!;
      return { doc, api, shadow, banner: shadow.querySelector<HTMLElement>(".banner")!, resize: () => sizes.forEach((run) => run()) };
    }

    it("shows the short text, two links and two equal buttons, and nothing else", async () => {
      const { banner } = await bar();
      assert.ok(banner.matches(".bar.bottom") && !banner.hidden);
      assert.equal(banner.querySelector(".desc")!.textContent, SHORT);
      assert.deepEqual(
        Array.from(banner.querySelectorAll("a, button"), (node) => node.textContent),
        ["Ustawienia", "Polityka prywatności", "Odrzuć", "Akceptuj"],
      );
      assert.equal(banner.querySelector("a")!.href, "https://a.test/privacy");
      assert.equal(banner.querySelectorAll(".head, .foot, .powered, img, .x").length, 0);
      assert.equal(banner.querySelectorAll(".actions > .btn").length, 2);
      const { banner: english } = await bar("", "en");
      assert.deepEqual(
        Array.from(english.querySelectorAll("a, button"), (node) => node.textContent),
        ["Settings", "Privacy policy", "Reject", "Accept"],
      );
    });

    it("keeps the full description and the full names under the settings, and the bar comes back", async () => {
      const { shadow, banner } = await bar();
      clickButton(banner, "Ustawienia");
      const dialog = shadow.querySelector(".dialog")!;
      assert.equal(visible(shadow, ".overlay"), true);
      assert.equal(dialog.querySelector(".full")!.textContent, FULL);
      assert.ok(dialog.textContent!.includes("Odrzuć wszystkie"));
      dialog.querySelector<HTMLElement>(".x")!.click();
      assert.equal(banner.hidden, false);
      assert.equal(shadow.activeElement?.textContent, "Ustawienia");
    });

    it("stores the same choice as the window, and gives its room back", async () => {
      for (const [name, analytics] of [["Odrzuć", false], ["Akceptuj", true]] as const) {
        const { doc, api, banner, resize } = await bar();
        const host = doc.getElementById("bitsnap-consent")!;
        resize();
        assert.equal(host.style.height, "60px");
        assert.equal(host.style.display, "block");
        assert.equal(doc.body.lastElementChild, host, "the room is at the end of the page");
        assert.equal(doc.documentElement.style.scrollPaddingBottom, "60px");
        clickButton(banner, name);
        await waitForExit();
        resize();
        assert.equal(host.style.height, "0px");
        assert.equal(doc.documentElement.style.scrollPaddingBottom, "");
        assert.deepEqual(api.get()?.c, { analytics, marketing: analytics, preferences: false });
        assert.equal(api.get()?.bv, 2);
        api.destroy();
      }
    });

    it("dresses a banner that is drawn later, after a choice is taken back", async () => {
      const markup = `<script id="s" data-locale="en" data-position="bar"></script>`;
      const before = setupDom(markup);
      const first = init(before.window.document.getElementById("s"))!;
      first.rejectAll();
      await first.ready;
      const cookie = before.window.document.cookie;
      first.destroy();

      const dom = setupDom(markup);
      dom.window.document.cookie = cookie;
      const api = init(dom.window.document.getElementById("s"))!;
      await api.ready;
      assert.equal(shadowOf(dom.window.document), null, "nothing is drawn while the choice stands");
      api.reset();
      await Promise.resolve();
      const banner = shadowOf(dom.window.document)!.querySelector(".banner")!;
      assert.ok(banner.classList.contains("bar"));
      assert.match(banner.querySelector(".desc")!.textContent!, /Essential cookies/, "without a short text the full one stays");
    });

    it("leaves every other position as it is", async () => {
      const dom = setupDom(`<script id="s" data-locale="en" data-position="bottom" data-short-description="x"></script>`);
      const api = init(dom.window.document.getElementById("s"))!;
      await api.ready;
      const shadow = shadowOf(dom.window.document)!;
      assert.equal(shadow.querySelector(".bar"), null);
      assert.ok(shadow.querySelector(".banner .head") && shadow.querySelector(".banner .powered"));
      assert.equal(shadow.querySelectorAll("style").length, 1);
      assert.equal(shadow.host.getAttribute("style"), null);
    });
  });

  it("parses data-branding safely into options.config.branding and preserves data-accent", () => {
    const dom = setupDom(
      `<script id="s" data-accent="#123456" data-branding='{"name":" My Shop ","logoUrl":"https://cdn.example/logo.png","darkLogoUrl":"http://insecure.example/logo.png","accentColor":"#ff0000","background":"#fff","text":"#111","border":"bad","radiusPx":12,"dark":true,"extra":"nope","__proto__":{"polluted":true}}'></script>`,
    );
    const options = readScriptOptions(dom.window.document.getElementById("s"));
    assert.deepEqual(options.config, {
      accentColor: "#123456",
      branding: {
        name: "My Shop",
        logoUrl: "https://cdn.example/logo.png",
        accentColor: "#ff0000",
        background: "#fff",
        text: "#111",
        radiusPx: 12,
        dark: true,
      },
    });
    assert.equal(({} as { polluted?: boolean }).polluted, undefined);
    assert.equal("extra" in options.config!.branding!, false);
    assert.equal("darkLogoUrl" in options.config!.branding!, false);
    assert.equal("border" in options.config!.branding!, false);
  });

  it("ignores malformed or non-object data-branding", () => {
    const dom = setupDom(
      `<script id="a" data-branding="{bad"></script>` +
        `<script id="b" data-branding='["x"]'></script>` +
        `<script id="c" data-branding="null"></script>` +
        `<script id="d" data-branding='{"unknown":1,"accentColor":"red"}'></script>`,
    );
    for (const id of ["a", "b", "c", "d"]) {
      assert.equal(readScriptOptions(dom.window.document.getElementById(id)).config, undefined, id);
    }
  });

  it("parses data-services only in preview mode without spreading untrusted fields", () => {
    const servicesJson = JSON.stringify([
      { name: " Google Analytics ", category: "analytics", cookies: ["_ga", 123], extra: true },
      { name: "Invalid", category: "unknown" },
      { name: " ", category: "marketing" },
      "not-an-object",
      { name: "Meta Pixel", category: "marketing" },
    ]);
    const dom = setupDom(
      `<script id="live" data-services='${servicesJson}'></script>` +
        `<script id="off" data-preview="off" data-services='${servicesJson}'></script>` +
        `<script id="preview" data-preview="on" data-accent="#123456" data-categories="analytics, marketing" data-branding='{"name":"Preview Shop"}' data-services='${servicesJson}'></script>` +
        `<script id="bad" data-preview="on" data-services="{bad"></script>` +
        `<script id="obj" data-preview="on" data-services='{"name":"GA","category":"analytics"}'></script>`,
    );
    assert.equal(readScriptOptions(dom.window.document.getElementById("live")).config, undefined);
    assert.equal(readScriptOptions(dom.window.document.getElementById("off")).config, undefined);
    assert.equal(readScriptOptions(dom.window.document.getElementById("bad")).config, undefined);
    assert.equal(readScriptOptions(dom.window.document.getElementById("obj")).config, undefined);
    const preview = readScriptOptions(dom.window.document.getElementById("preview"));
    assert.equal(preview.preview, true);
    assert.deepEqual(preview.categories, { analytics: true, marketing: true, preferences: false });
    assert.deepEqual(preview.config, {
      accentColor: "#123456",
      branding: { name: "Preview Shop" },
      services: [
        { name: "Google Analytics", category: "analytics", cookies: ["_ga"] },
        { name: "Meta Pixel", category: "marketing" },
      ],
    });
  });

  it("renders branding and services in preview mode with no side effects", async () => {
    const dom = setupDom(
      `<script id="s" data-project="pk_test" data-preview="on" data-locale="en" data-categories="analytics, marketing" data-branding='{"name":"Brand Co","logoUrl":"https://cdn.example/logo.png","radiusPx":16}' data-services='[{"name":"Google Analytics","category":"analytics","cookies":["_ga"]},{"name":"Meta Pixel","category":"marketing"}]'></script>`,
    );
    const originalFetch = globalThis.fetch;
    let fetches = 0;
    globalThis.fetch = (async () => {
      fetches++;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const win = dom.window as unknown as { dataLayer?: unknown[] };
    win.dataLayer = [];
    let events = 0;
    dom.window.addEventListener("bitsnap:consent", () => events++);
    try {
      const api = init(dom.window.document.getElementById("s"));
      assert.ok(api);
      await api!.ready;
      const root = shadowOf(dom.window.document)!;
      assert.ok(root.querySelector(".banner")!.classList.contains("center"));
      assert.equal(root.querySelector(".banner .brand")?.textContent, "Brand Co");
      assert.equal(root.querySelector<HTMLImageElement>(".banner .head img")?.src, "https://cdn.example/logo.png");
      (Array.from(root.querySelectorAll("button")).find((b) => b.textContent === "Settings") as HTMLButtonElement).click();
      assert.match(root.querySelector(".dialog")!.textContent!, /Google Analytics/);
      assert.match(root.querySelector(".dialog")!.textContent!, /_ga/);
      assert.match(root.querySelector(".dialog")!.textContent!, /Meta Pixel/);
      (Array.from(root.querySelectorAll(".dialog button")).find((b) => b.textContent === "Accept all") as HTMLButtonElement).click();
      assert.equal(dom.window.document.cookie, "");
      assert.equal(api!.get(), null);
      assert.equal(fetches, 0);
      assert.equal(events, 0);
      assert.deepEqual(win.dataLayer, []);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("starts once even when the script is included twice", async () => {
    const dom = setupDom(`<script id="s"></script>`);
    const script = dom.window.document.getElementById("s");
    const first = init(script);
    const second = init(script);
    assert.ok(first);
    assert.strictEqual(first, second);
    assert.strictEqual(dom.window.BitsnapConsent, first);
    await first!.ready;
    assert.equal(dom.window.document.querySelectorAll("#bitsnap-consent").length, 1);
    assert.ok(shadowOf(dom.window.document));
  });
});
