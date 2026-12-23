import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { init, readScriptOptions } from "./embed.ts";
import { setupDom, shadowOf } from "./core/testing.ts";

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
