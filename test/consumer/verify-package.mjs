import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { gzipSync } from "node:zlib";

/**
 * Packaging check for the built output.
 *
 * Run after `pnpm build`: it verifies the declaration files, the CSS subpath and
 * the legacy runtime exports, plus that the checkout appearance rules survived
 * bundling without being rewritten into `.bitsnap-react` descendant selectors.
 */

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dist = join(packageRoot, "dist");
const packageJSON = JSON.parse(
  readFileSync(join(packageRoot, "package.json"), "utf8"),
);

/**
 * Source of a dist file plus every `chunk-*` file it imports or requires,
 * followed transitively. Returns the concatenated text and the files read.
 */
function readWithChunks(file) {
  const seen = new Set();
  const queue = [file];
  const texts = [];
  while (queue.length > 0) {
    const current = queue.shift();
    if (seen.has(current)) continue;
    seen.add(current);
    const text = readFileSync(join(dist, current), "utf8");
    texts.push(text);
    const base = dirname(current);
    for (const match of text.matchAll(/(?:from\s*|import\s*\(\s*|require\(\s*|import\s*)["'](\.{1,2}\/[^"']*chunk-[^"']+)["']/g)) {
      queue.push(join(base, match[1]));
    }
  }
  return { text: texts.join("\n"), files: [...seen] };
}

const requiredFiles = [
  "index.js",
  "index.mjs",
  "index.d.ts",
  "index.d.mts",
  "index.css",
  "cart.css",
  "testimonials.css",
  "google-reviews.css",
  "models.d.ts",
  "internal.d.ts",
  "errors.d.ts",
  "catalog.js",
  "catalog.mjs",
  "catalog.d.ts",
  "catalog.d.mts",
  "cart.js",
  "cart.mjs",
  "cart.d.ts",
  "cart.d.mts",
  "course.js",
  "course.mjs",
  "course.d.ts",
  "course.d.mts",
  "course-core.js",
  "course-core.mjs",
  "course-core.d.ts",
  "course-core.d.mts",
  "chat.js",
  "chat.mjs",
  "chat.d.ts",
  "chat.d.mts",
  "consent.js",
  "consent.mjs",
  "consent.d.ts",
  "consent.d.mts",
  "embed/consent.js",
  "analytics.js",
  "analytics.mjs",
  "analytics.d.ts",
  "analytics.d.mts",
  "embed/analytics.js",
  "live-chat.js",
  "live-chat.mjs",
  "live-chat.d.ts",
  "live-chat.d.mts",
  "embed/bitsnap-chat.js",
  "embed/bitsnap-chat-panel.js",
  "embed/bitsnap-chat-message.js",
  "search.js",
  "search.mjs",
  "search.d.ts",
  "search.d.mts",
  "embed/bitsnap-search.js",
  "viewer3d.mjs",
  "viewer3d.d.mts",
];

for (const file of requiredFiles) {
  assert.ok(
    existsSync(join(dist, file)),
    `missing build output: dist/${file} (run "pnpm build" first)`,
  );
}

for (const [subpath, entry] of Object.entries(packageJSON.exports)) {
  const targets =
    typeof entry === "string"
      ? [entry]
      : Object.values(entry).flat().filter((target) => typeof target === "string");

  for (const target of targets) {
    assert.ok(
      existsSync(join(packageRoot, target)),
      `package export "${subpath}" points at a missing file: ${target}`,
    );
  }
}

assert.ok(packageJSON.sideEffects.includes("*.css"));

const legacyExports = [
  "BitsnapCheckout",
  "ApplePayButton",
  "GooglePayButton",
  "InPostPayButton",
  "RevolutPayButton",
  "NotificationsComponent",
  "setProjectID",
  "getLocale",
  "setLocale",
  "setCustomHost",
  "createCheckout",
  "createPaymentURL",
  "Panel",
  "PanelLogin",
  "PanelProvider",
  "PublicOrderPage",
  "setTheme",
  "setHost",
  "setLoginURL",
  "setPanelURL",
];

const built = await import(join(dist, "index.mjs"));

for (const name of legacyExports) {
  assert.equal(typeof built[name], "function", `missing export: ${name}`);
}

assert.equal(typeof built.Bitsnap, "object", "missing export: Bitsnap");

for (const method of ["addProductToCart", "showCart", "hideCart"]) {
  assert.equal(
    typeof built.Bitsnap[method],
    "function",
    `missing export: Bitsnap.${method}`,
  );
}

const catalogNames = [
  "ProductList",
  "useProducts",
  "useCategories",
  "fetchCategories",
  "formatProductPrice",
  "ProductListError",
  "ShopTestimonials",
  "useShopTestimonials",
  "fetchShopTestimonials",
  "ShopTestimonialsError",
  "GoogleReviews",
  "useGoogleReviews",
  "fetchGoogleReviews",
  "GoogleReviewsError",
];

for (const [file, kind] of [
  ["index.mjs", "esm"],
  ["catalog.mjs", "esm"],
  ["index.js", "cjs"],
  ["catalog.js", "cjs"],
]) {
  const target = join(dist, file);
  const loaded =
    kind === "esm" ? await import(target) : createRequire(import.meta.url)(target);
  for (const name of catalogNames) {
    assert.equal(
      typeof loaded[name],
      "function",
      `missing catalog export ${name} in dist/${file}`,
    );
  }
}

// The CommonJS catalog entry re-exports index.js, so both share one module
// instance (cart state, constants, stores) instead of two bundled copies.
{
  const require = createRequire(import.meta.url);
  const cjsIndex = require(join(dist, "index.js"));
  const cjsCatalog = require(join(dist, "catalog.js"));
  const esmCatalog = await import(join(dist, "catalog.mjs"));
  for (const name of Object.keys(cjsCatalog).filter((key) => key !== "__esModule")) {
    assert.strictEqual(
      cjsCatalog[name],
      cjsIndex[name],
      `dist/catalog.js ${name} is not the same instance as dist/index.js`,
    );
  }
  assert.deepEqual(
    Object.keys(cjsCatalog).filter((key) => key !== "__esModule").sort(),
    Object.keys(esmCatalog).sort(),
    "dist/catalog.js exports differ from dist/catalog.mjs",
  );
  assert.ok(
    readFileSync(join(dist, "catalog.js"), "utf8").length < 2000,
    "dist/catalog.js must be a thin re-export of index.js",
  );
}

// The ESM catalog entry must not load the checkout up front: the cart is a
// dynamic import that only runs on the first "Add to cart" click.
const catalogEsm = readFileSync(join(dist, "catalog.mjs"), "utf8");
assert.ok(
  !/from"\.\/(CartProvider|methods)-/.test(catalogEsm),
  "dist/catalog.mjs imports the checkout statically",
);

// `bitsnap-react/cart` (1.32.0): the cart without the rest of the SDK. Its
// runtime names are listed once, in scripts/cart-exports.mjs (the CommonJS
// shim is built from the same list).
{
  const { CART_EXPORTS } = await import(
    pathToFileURL(join(packageRoot, "scripts", "cart-exports.mjs")).href
  );
  const require = createRequire(import.meta.url);
  const esmCart = await import(join(dist, "cart.mjs"));
  const cjsCart = require(join(dist, "cart.js"));
  const cjsIndex = require(join(dist, "index.js"));
  const names = (entry) => Object.keys(entry).filter((key) => key !== "__esModule").sort();
  const expected = [...CART_EXPORTS].sort();

  assert.deepEqual(names(esmCart), expected, "dist/cart.mjs exports differ from scripts/cart-exports.mjs");
  assert.deepEqual(names(cjsCart), expected, "dist/cart.js exports differ from scripts/cart-exports.mjs");
  for (const name of expected) {
    // Same values as the main entry, so an app that mixes `.` and `/cart` has one cart.
    assert.strictEqual(esmCart[name], built[name], `dist/cart.mjs ${name} is not the one dist/index.mjs exports`);
    assert.strictEqual(cjsCart[name], cjsIndex[name], `dist/cart.js ${name} is not the one dist/index.js exports`);
  }
  assert.equal(typeof esmCart.BitsnapCheckout, "function");
  assert.equal(typeof cjsCart.BitsnapCheckout, "function");
  for (const method of ["addProductToCart", "showCart", "hideCart", "warmUp"]) {
    assert.equal(typeof esmCart.Bitsnap[method], "function", `missing Bitsnap.${method} in dist/cart.mjs`);
  }
  assert.ok(
    readFileSync(join(dist, "cart.js"), "utf8").length < 2000,
    "dist/cart.js must only re-export the shared chunks",
  );

  // Resolution through the exports map: both import conditions, the types, and the stylesheet.
  const exportsMap = packageJSON.exports;
  assert.equal(exportsMap["./cart"].import.default, "./dist/cart.mjs");
  assert.equal(exportsMap["./cart"].require.default, "./dist/cart.js");
  assert.equal(exportsMap["./cart"].import.types, "./dist/cart.d.mts");
  assert.equal(exportsMap["./cart"].require.types, "./dist/cart.d.ts");
  assert.deepEqual(packageJSON.typesVersions["*"].cart, ["./dist/cart.d.ts"]);
  for (const subpath of ["./cart/cart.css", "./dist/cart.css"]) {
    assert.equal(exportsMap[subpath].import, "./dist/cart.css", `${subpath} must point at dist/cart.css`);
    assert.equal(exportsMap[subpath].require, "./dist/cart.css", `${subpath} must point at dist/cart.css`);
  }
  const resolved = createRequire(join(packageRoot, "package.json"));
  assert.equal(resolved.resolve("bitsnap-react/cart"), join(dist, "cart.js"));
  assert.equal(resolved.resolve("bitsnap-react/cart/cart.css"), join(dist, "cart.css"));
  assert.equal(resolved.resolve("bitsnap-react/testimonials.css"), join(dist, "testimonials.css"));
  assert.equal(resolved.resolve("bitsnap-react/google-reviews.css"), join(dist, "google-reviews.css"));

  // The declarations do not pull zod in, and say what the entry exports.
  const cartDeclaration = readFileSync(join(dist, "cart.d.mts"), "utf8");
  for (const name of ["BitsnapCartProps", "LinkRequest", "CheckoutAppearance", "BuyErrorData"]) {
    assert.match(cartDeclaration, new RegExp(name), `dist/cart.d.mts lacks ${name}`);
  }
  // No declaration `cart` reaches (itself plus the shared `.d.ts` files it imports) needs zod
  // or the `models` entry, which is where zod's types live.
  for (const entry of ["cart.d.mts", "cart.d.ts"]) {
    const seen = new Set();
    const queue = [entry];
    while (queue.length > 0) {
      const current = queue.shift();
      if (seen.has(current)) continue;
      seen.add(current);
      const text = readFileSync(join(dist, current), "utf8");
      assert.doesNotMatch(text, /^\s*(?:import|export)\b[^\n;]*['"]zod['"]/m, `dist/${current} imports zod`);
      for (const match of text.matchAll(/^\s*(?:import|export)\b[^\n;]*?['"](\.\/[^'"]+)['"]/gm)) {
        const target = match[1].replace(/\.mjs$/, ".d.mts").replace(/\.js$/, ".d.ts");
        assert.ok(!/(^|\/)models\.d\.m?ts$/.test(target), `dist/${current} imports the models entry (${target})`);
        queue.push(target);
      }
    }
  }

  // What a bundler ships for `import { BitsnapCheckout } from "bitsnap-react/cart"`: the metafile
  // lists every module of the static and the lazy graph. None of these may be in it.
  const result = await build({
    stdin: { contents: 'import { BitsnapCheckout } from "./dist/cart.mjs"; console.log(BitsnapCheckout);', resolveDir: packageRoot },
    bundle: true,
    format: "esm",
    platform: "browser",
    splitting: true,
    outdir: join(packageRoot, ".cart-subpath-check"),
    write: false,
    metafile: true,
    logLevel: "silent",
    external: ["react", "react-dom", "react/jsx-runtime"],
    loader: { ".css": "empty" },
  });
  const modules = Object.keys(result.metafile.inputs);
  for (const forbidden of [
    "node_modules/zod/",
    "node_modules/hls.js/",
    "node_modules/dompurify/",
    "node_modules/lucide-react/",
    "node_modules/tailwind-merge/",
    "node_modules/class-variance-authority/",
    "node_modules/@radix-ui/react-select/",
    "node_modules/react-phone-number-input/",
    "node_modules/input-otp/",
  ]) {
    const hits = modules.filter((file) => file.includes(forbidden));
    assert.deepEqual(hits, [], `the cart subpath bundle contains ${forbidden}`);
  }
  assert.ok(
    modules.some((file) => file.includes("node_modules/") && file.includes("@bufbuild/protobuf")),
    "the metafile looks empty: no dependency of the cart was resolved",
  );

  // The static dist files of `cart.mjs` carry no panel and no returns markup.
  const staticFiles = new Set();
  const queue = ["cart.mjs"];
  while (queue.length > 0) {
    const current = queue.shift();
    if (staticFiles.has(current)) continue;
    staticFiles.add(current);
    const text = readFileSync(join(dist, current), "utf8");
    for (const match of text.matchAll(/(?:from\s*|import\s*)["'](\.{1,2}\/[^"']+\.mjs)["']/g)) {
      queue.push(join(dirname(current), match[1]));
    }
  }
  const staticText = [...staticFiles].map((file) => readFileSync(join(dist, file), "utf8")).join("\n");
  const everything = readWithChunks("index.mjs").text;
  for (const marker of ["data-bitsnap-panel", "data-bitsnap-returns"]) {
    assert.ok(everything.includes(marker), `control: ${marker} is not in the main entry at all`);
    assert.ok(!staticText.includes(marker), `the static graph of dist/cart.mjs contains ${marker}`);
  }
}

// The course view is a subpath that `Panel` loads on demand: the main ESM
// entry must reach it only through a dynamic import, so the video player,
// the sanitizer and the tests stay out of the main bundle.
{
  const courseNames = [
    "PanelCourse",
    "createRpcCourseDataSource",
    "createCourseDataSource",
    "sanitizeLessonHtml",
    "getCourseTexts",
    "CourseError",
  ];
  const require = createRequire(import.meta.url);
  const esmCourse = await import(join(dist, "course.mjs"));
  const cjsCourse = require(join(dist, "course.js"));
  for (const name of courseNames) {
    assert.equal(typeof esmCourse[name], "function", `missing course export ${name} in dist/course.mjs`);
    assert.equal(typeof cjsCourse[name], "function", `missing course export ${name} in dist/course.js`);
  }

  const indexEsm = readFileSync(join(dist, "index.mjs"), "utf8");
  const chunks = [...indexEsm.matchAll(/from"\.\/(chunk-[\w-]+\.mjs)"/g)].map(
    (match) => readFileSync(join(dist, match[1]), "utf8"),
  );
  const mainBundle = [indexEsm, ...chunks].join("\n");
  assert.ok(
    /import\("\.\/course\.mjs"\)/.test(mainBundle),
    "Panel does not load the course view through import(\"./course.mjs\")",
  );
  assert.ok(
    !mainBundle.includes("data-bitsnap-course"),
    "the course view is part of the main ESM bundle",
  );

  const courseDeclaration = readFileSync(join(dist, "course.d.ts"), "utf8");
  for (const name of ["PanelCourseProps", "CourseDataSource", "createRpcCourseDataSource"]) {
    assert.match(courseDeclaration, new RegExp(name), `dist/course.d.ts lacks ${name}`);
  }
}

// `bitsnap-react/course-core` is the DOM-free part of the course view (an
// Expo app imports it): no React, no DOM library, nothing that needs a window,
// in the entry and in every chunk it loads.
{
  const coreNames = [
    "pollSubmission",
    "nextPollDelay",
    "watchSubmission",
    "createCourseDataSource",
    "createCourseClient",
    "splitCheckQuestions",
    "inlineAnswerEvent",
    "answerSet",
    "checkVersion",
    "answerStoreKey",
    "createTestAttempt",
    "attemptGate",
    "safeAnswerStore",
    "createMemoryAnswerStore",
    "questionCountText",
    "answerPromptText",
    "pluralForm",
    "CourseError",
  ];
  // Helpers of the web player.
  const notCoreNames = [
    "mapLessonBody",
    "formatBytes",
    "moveItem",
    "splitGapTemplate",
  ];
  // Walks the static graph of an entry in one module format (ESM `from` /
  // side-effect `import`, CJS `require`), returning [file, source] pairs.
  const walk = (entry, linkPattern) => {
    const visited = new Set();
    const pending = [entry];
    const found = [];
    while (pending.length > 0) {
      const file = pending.pop();
      if (visited.has(file)) continue;
      visited.add(file);
      const source = readFileSync(join(dist, file), "utf8");
      found.push([file, source]);
      for (const match of source.matchAll(linkPattern)) pending.push(match[1]);
    }
    return found;
  };
  const esmSources = walk("course-core.mjs", /(?:from|import)\s*"\.\/([\w.-]+\.mjs)"/g);
  const cjsSources = walk("course-core.js", /require\(\s*"\.\/([\w.-]+\.js)"\s*\)/g);
  assert.ok(esmSources.length > 0 && cjsSources.length > 0);
  const forbiddenEsm = /from\s*"(dompurify|hls\.js|lucide-react|react(-dom)?)(\/[^"]*)?"|import\s*"(dompurify|hls\.js|lucide-react|react(-dom)?)(\/[^"]*)?"/;
  const forbiddenCjs = /require\(\s*"(dompurify|hls\.js|lucide-react|react(-dom)?)(\/[^"]*)?"\s*\)/;
  for (const [file, source] of esmSources) {
    const hit = source.match(forbiddenEsm);
    assert.equal(hit, null, `${file} (loaded by course-core.mjs) imports ${hit?.[0]}`);
    assert.ok(!/\bimport\s*\(/.test(source), `${file} (loaded by course-core.mjs) has a dynamic import(`);
    assert.ok(!source.includes("data-bitsnap-course"), `${file} (loaded by course-core) carries the course view`);
  }
  for (const [file, source] of cjsSources) {
    const hit = source.match(forbiddenCjs);
    assert.equal(hit, null, `${file} (loaded by course-core.js) requires ${hit?.[0]}`);
    assert.ok(!/\bimport\s*\(/.test(source), `${file} (loaded by course-core.js) has a dynamic import(`);
    assert.ok(!source.includes("data-bitsnap-course"), `${file} (loaded by course-core.js) carries the course view`);
  }
  // Loads and works in a plain Node process: no window, no document.
  const { execFileSync } = await import("node:child_process");
  const script = `
    if (typeof window !== "undefined" || typeof document !== "undefined") throw new Error("a DOM is present");
    const core = await import(${JSON.stringify(pathToFileURL(join(dist, "course-core.mjs")).href)});
    const cjs = (await import("node:module")).createRequire(import.meta.url)(${JSON.stringify(join(dist, "course-core.js"))});
    for (const name of ${JSON.stringify(coreNames)}) {
      if (typeof core[name] !== "function") throw new Error("missing ESM export " + name);
      if (typeof cjs[name] !== "function") throw new Error("missing CJS export " + name);
    }
    for (const name of ${JSON.stringify(notCoreNames)}) {
      if (name in core || name in cjs) throw new Error("course-core exports " + name);
    }
    if ("default" in core) throw new Error("course-core has a default export");
    const texts = core.getCourseTexts(undefined, "pl");
    if (core.answerPromptText(texts, 2) !== "Odpowiedz na 2 pytania") throw new Error("plural forms");
  `;
  execFileSync(process.execPath, ["--input-type=module", "-e", script], { stdio: "inherit" });
  const exportsEntry = packageJSON.exports["./course-core"];
  assert.equal(exportsEntry.import.default, "./dist/course-core.mjs");
  assert.equal(exportsEntry.require.default, "./dist/course-core.js");
  const declaration = readFileSync(join(dist, "course-core.d.ts"), "utf8");
  assert.ok(!/export\s*\*/.test(declaration), "dist/course-core.d.ts re-exports a whole module (named exports only)");
  for (const name of ["AnswerStore", "InlineAnswers", "CourseDataSource", "LessonSegment", "CourseRpcClient", "createCourseClient"]) {
    assert.match(declaration, new RegExp(name), `dist/course-core.d.ts lacks ${name}`);
  }
}

// The buyer chat is a subpath that `Panel`, `ChatThread` and `Channel` of the
// main entry load on demand, and the NATS client is a dynamic import of the
// chat itself: shops without chat download neither.
{
  const chatNames = [
    "ChatThread",
    "Channel",
    "PanelMessages",
    "createChatClient",
    "startLive",
    "useConversation",
    "addPackToCart",
    "getChatTexts",
    "ChatError",
  ];
  const require = createRequire(import.meta.url);
  const esmChat = await import(join(dist, "chat.mjs"));
  const cjsChat = require(join(dist, "chat.js"));
  for (const name of chatNames) {
    assert.equal(typeof esmChat[name], "function", `missing chat export ${name} in dist/chat.mjs`);
    assert.equal(typeof cjsChat[name], "function", `missing chat export ${name} in dist/chat.js`);
  }
  for (const name of ["ChatThread", "Channel"]) {
    assert.equal(typeof built[name], "function", `missing export ${name} in dist/index.mjs`);
  }

  const { text: mainBundle, files } = readWithChunks("index.mjs");
  assert.ok(
    /import\("\.\/chat\.mjs"\)/.test(mainBundle),
    "the main entry does not load the chat through import(\"./chat.mjs\")",
  );
  assert.ok(!files.includes("chat.mjs"), "dist/index.mjs imports dist/chat.mjs statically");
  assert.ok(!mainBundle.includes("data-bitsnap-chat"), "the chat view is part of the main ESM bundle");
  assert.ok(!mainBundle.includes("@nats-io/nats-core"), "the main ESM bundle reaches the NATS client");

  const { text: chatBundle } = readWithChunks("chat.mjs");
  assert.ok(
    /import\("@nats-io\/nats-core"\)/.test(chatBundle) &&
      !/from"@nats-io\/nats-core"/.test(chatBundle),
    "the chat must load @nats-io/nats-core with a dynamic import",
  );

  const chatDeclaration = readFileSync(join(dist, "chat.d.ts"), "utf8");
  for (const name of ["ChatThreadProps", "ChannelProps", "ChatClient", "ChatTexts"]) {
    assert.match(chatDeclaration, new RegExp(name), `dist/chat.d.ts lacks ${name}`);
  }
}

// The CommonJS course entry shares the configuration, transport and session
// modules with the main entry: what a CommonJS consumer sets through
// `bitsnap-react` has to reach the default data source of the course view.
{
  const require = createRequire(import.meta.url);
  const main = require(join(dist, "index.js"));
  const cjsCourse = require(join(dist, "course.js"));
  const host = "https://lms.example.test";
  const panelHost = "https://panel.example.test";
  const token = "panel-session-token-for-test";

  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  const requests = [];
  globalThis.window = {
    localStorage: {
      getItem: (key) =>
        key === `bitsnap-panel-session:${encodeURIComponent(panelHost)}:${encodeURIComponent("project-1")}`
          ? token
          : null,
      setItem() {},
      removeItem() {},
    },
  };
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    requests.push({
      url: request.url,
      body: Buffer.from(await request.arrayBuffer()).toString("latin1"),
    });
    throw new Error("stop after the first request");
  };
  const log = console.log;
  console.log = () => {};
  try {
    main.setCustomHost(host);
    main.setPanelProjectID("project-1");
    main.setHost(panelHost);
    await cjsCourse
      .createRpcCourseDataSource({ accessId: "access-1" })
      .getCourse()
      .catch(() => {});
  } finally {
    console.log = log;
    globalThis.fetch = previousFetch;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }

  assert.equal(requests.length, 1, "the course data source sent no request");
  assert.ok(
    requests[0].url.startsWith(`${host}/api/rpc/`),
    `dist/course.js ignores the host set through dist/index.js: ${requests[0].url}`,
  );
  assert.ok(
    requests[0].body.includes(token),
    "dist/course.js did not find the panel session set up through dist/index.js",
  );
}

// Bitsnap Consent: the subpath renders nothing on the server and does not touch
// the DOM on import; the standalone script is self-contained and small.
{
  const require = createRequire(import.meta.url);
  const { renderToString } = require("react-dom/server");
  const { createElement } = require("react");
  const consentNames = ["BitsnapConsent", "useConsent", "createConsent", "mergeConfig", "mergeTexts"];
  const esmConsent = await import(join(dist, "consent.mjs"));
  const cjsConsent = require(join(dist, "consent.js"));
  for (const name of consentNames) {
    assert.equal(typeof esmConsent[name], "function", `missing consent export ${name} in dist/consent.mjs`);
    assert.equal(typeof cjsConsent[name], "function", `missing consent export ${name} in dist/consent.js`);
  }
  assert.equal(renderToString(createElement(cjsConsent.BitsnapConsent, { projectKey: "pk" })), "");

  const embed = readFileSync(join(dist, "embed/consent.js"));
  const embedText = embed.toString("utf8");
  assert.ok(!/require\(|from"react/.test(embedText), "dist/embed/consent.js must not import anything");
  assert.ok(!embedText.includes("react-dom"), "dist/embed/consent.js must not bundle React");
  const gzipped = gzipSync(embed, { level: 9 }).length;
  // 13 KB since 1.16.0: the fade-in/out (1.15.0) took the script to ~12.6 KB.
  // 14.5 KB since 1.50.0: @bitsnap/core 0.3.1 (center layout, branding, WCAG
  // palette, explicit optional switches) plus embed data-branding/data-services
  // parsing (reusing mergeConfig) took the script to 14229 B gzipped.
  // 15.25 KB since 1.59.3: the event contract of @bitsnap/core 0.4.1, which the consent code carries along, took the
  // script to 15338 B gzipped.
  // 16 KB since 1.61.0: the slim bar (`data-position="bar"`), mostly its styles, took the script to 16248 B gzipped.
  assert.ok(gzipped < 16 * 1024, `dist/embed/consent.js is ${gzipped} bytes gzipped (limit 16384)`);
}

// Shop search: a subpath of its own, so a shop without it downloads nothing of it.
{
  const require = createRequire(import.meta.url);
  const esmSearch = await import(join(dist, "search.mjs"));
  const cjsSearch = require(join(dist, "search.js"));
  for (const name of ["ShopSearch", "useShopSearch", "fetchShopSearch", "buildShopSearchURL", "parseShopSearchAnswer", "safeSearchHref", "sendShopSearchClick", "resolveSearchTexts"]) {
    assert.equal(typeof esmSearch[name], "function", `missing search export ${name} in dist/search.mjs`);
    assert.equal(typeof cjsSearch[name], "function", `missing search export ${name} in dist/search.js`);
    assert.ok(!(name in built), `the main entry exports ${name}`);
  }
  const { text: mainBundle } = readWithChunks("index.mjs");
  assert.ok(!mainBundle.includes("data-bitsnap-search"), "the search is part of the main ESM bundle");
  const { text: searchBundle } = readWithChunks("search.mjs");
  assert.ok(!/from\s*"(?!react"|\.\/)/.test(searchBundle), "dist/search.mjs imports something else than react");
}

// Merchant analytics: the subpath is inert on the server, nothing in it or in
// the standalone script touches cookies or Web Storage, and the script stays small.
{
  const require = createRequire(import.meta.url);
  const { renderToString } = require("react-dom/server");
  const { createElement } = require("react");
  const analyticsNames = [
    "createTracker",
    "initTracker",
    "getTracker",
    "resetTracker",
    "BitsnapAnalyticsProvider",
    "useAnalytics",
    "InstrumentProvider",
    "useInstrument",
    "useInstrumentContext",
    "scoreBucket",
    "loadAnalyticsTools",
    "reportShopEvent",
  ];
  const esmAnalytics = await import(join(dist, "analytics.mjs"));
  const cjsAnalytics = require(join(dist, "analytics.js"));
  for (const name of analyticsNames) {
    assert.equal(typeof esmAnalytics[name], "function", `missing analytics export ${name} in dist/analytics.mjs`);
    assert.equal(typeof cjsAnalytics[name], "function", `missing analytics export ${name} in dist/analytics.js`);
  }
  const tree = (analytics) =>
    createElement(
      analytics.BitsnapAnalyticsProvider,
      { projectKey: "Ab12Cd" },
      createElement("p", null, "child"),
    );
  assert.equal(renderToString(tree(cjsAnalytics)), "<p>child</p>");
  assert.equal(renderToString(tree(esmAnalytics)), "<p>child</p>");
  const outside = cjsAnalytics.useAnalytics;
  assert.equal(typeof outside, "function");

  const declaration = readFileSync(join(dist, "analytics.d.ts"), "utf8");
  for (const name of ["BitsnapAnalyticsProviderProps", "TrackerOptions", "EventProps"]) {
    assert.match(declaration, new RegExp(name), `dist/analytics.d.ts lacks ${name}`);
  }

  const embed = readFileSync(join(dist, "embed/analytics.js"));
  const embedText = embed.toString("utf8");
  assert.ok(!/require\(|from"react/.test(embedText), "dist/embed/analytics.js must not import anything");
  assert.ok(!embedText.includes("react-dom"), "dist/embed/analytics.js must not bundle React");
  for (const file of ["embed/analytics.js", "analytics.mjs", "analytics.js"]) {
    // The entries can be thin stubs that import `chunk-*` files: scan those too.
    const { text, files } = readWithChunks(file);
    assert.ok(
      !/localStorage|sessionStorage|indexedDB|document\.cookie/.test(text),
      `dist/${file} (with ${files.join(", ")}) refers to cookies or Web Storage`,
    );
    if (file !== "embed/analytics.js") {
      assert.ok(files.length > 1, `dist/${file} imports no chunk: the scan would miss the tracker code`);
    }
  }
  const gzipped = gzipSync(embed, { level: 9 }).length;
  // 8.25 KB since 1.29.1: making `bitsnap.site` a Bitsnap host and keeping cookies off shared
  // roots (host list, parent-domain split, full-chain expiry) took the script from ~8.08 KB to
  // 8.21 KB. Trimming the new code saved only a few bytes; the rest is the validated event
  // contract the tracker shares with the collector.
  // 8.75 KB since 1.42.0: the consent source (the project's Bitsnap banner declared up front,
  // the seller's own consent tool, `bitsnap.consent()` and the checkout `denied` marker) took
  // the script from ~8.2 KB to ~8.5 KB.
  // 9.75 KB since 1.59.3: @bitsnap/core 0.4.1 brought the event contract level with the collector (the shop search, the
  // quote configurators, the dashboard's newer events). The tracker drops a name it does not know, so it needs them all.
  assert.ok(gzipped < 9984, `dist/embed/analytics.js is ${gzipped} bytes gzipped (limit 9984)`);
}

// 3D viewer: `bitsnap-react/viewer3d` is ESM only and the only entry that can
// reach three / React Three Fiber, and only through a dynamic import. The main
// and catalog entries must never reach them, statically or dynamically.
{
  const THREE_IMPORT = /(?:from\s*|import\s*\(\s*|require\(\s*|import\s*)["'](?:three(?:\/[^"']*)?|@react-three\/[^"']+)["']/;

  /** Files reachable from `file` through relative imports (static, or static + dynamic). */
  function reachable(file, { dynamic }) {
    const seen = new Set();
    const queue = [file];
    while (queue.length > 0) {
      const current = queue.shift();
      if (seen.has(current)) continue;
      seen.add(current);
      const text = readFileSync(join(dist, current), "utf8");
      const pattern = dynamic
        ? /(?:from\s*|import\s*\(\s*|require\(\s*|import\s*)["'](\.{1,2}\/[^"']+)["']/g
        : /(?:from\s*|require\(\s*|import\s*)["'](\.{1,2}\/[^"']+)["']/g;
      for (const match of text.matchAll(pattern)) {
        if (/\.css$/.test(match[1])) continue;
        queue.push(join(dirname(current), match[1]));
      }
    }
    return [...seen];
  }
  const reachesThree = (files) =>
    files.filter((file) => THREE_IMPORT.test(readFileSync(join(dist, file), "utf8")));

  for (const entry of ["index.mjs", "catalog.mjs", "index.js", "catalog.js"]) {
    const files = reachable(entry, { dynamic: true });
    assert.deepEqual(
      reachesThree(files),
      [],
      `dist/${entry} reaches three or @react-three (${files.length} files checked)`,
    );
    assert.ok(
      !files.some((file) => /^viewer3d|Viewer3D-/.test(file)),
      `dist/${entry} reaches the 3D viewer`,
    );
  }

  const viewerStatic = reachable("viewer3d.mjs", { dynamic: false });
  assert.deepEqual(
    reachesThree(viewerStatic),
    [],
    "dist/viewer3d.mjs imports three statically: it must stay behind import()",
  );
  const viewerAll = reachable("viewer3d.mjs", { dynamic: true });
  assert.ok(
    reachesThree(viewerAll).some((file) => /^Viewer3D-/.test(file)),
    "the lazy Viewer3D chunk of dist/viewer3d.mjs does not import three",
  );

  // ESM only: no `require` condition, and the CommonJS file only says so.
  const viewerExport = packageJSON.exports["./viewer3d"];
  assert.ok(viewerExport.import, "package.json exports ./viewer3d without import");
  assert.equal(viewerExport.require, undefined, "./viewer3d must be ESM only");
  for (const peer of ["three", "@react-three/fiber", "@react-three/drei"]) {
    assert.ok(packageJSON.peerDependencies[peer], `missing peer dependency ${peer}`);
    assert.equal(
      packageJSON.peerDependenciesMeta?.[peer]?.optional,
      true,
      `peer dependency ${peer} must be optional`,
    );
  }

  const viewer = await import(join(dist, "viewer3d.mjs"));
  for (const name of ["Product3DViewer", "Model3DViewer", "useProduct3DModel", "formatModelSize"]) {
    assert.equal(typeof viewer[name], "function", `missing viewer3d export ${name}`);
  }
  assert.equal(viewer.AUTO_LOAD_MAX_BYTES, 10 * 1024 * 1024);

  // The server render shows the poster and never loads three.
  const { renderToString } = await import("react-dom/server");
  const { createElement } = await import("react");
  const html = renderToString(
    createElement(viewer.Model3DViewer, {
      model: {
        previewUrl: "https://files.example.test/m.glb",
        previewSize: 24 * 1024 * 1024,
        thumbnailUrl: "https://files.example.test/t.webp",
        illustrative: true,
      },
      productName: "Figurka",
    }),
  );
  assert.match(html, /data-bitsnap-viewer3d/);
  assert.match(html, /t\.webp/);
  assert.match(html, /Model 3D jest poglądowy/);
  assert.equal(renderToString(createElement(viewer.Product3DViewer, { productId: "prodv2_x", projectID: "p" })), "");

  const declaration = readFileSync(join(dist, "viewer3d.d.mts"), "utf8");
  for (const name of ["Product3DViewerProps", "UseProduct3DModelResult", "Model3DView", "Viewer3DCopy"]) {
    assert.match(declaration, new RegExp(name), `dist/viewer3d.d.mts lacks ${name}`);
  }
}

const returnsNames = [
  // 1.6.0 names
  "BitsnapReturns",
  "BitsnapReturnsProvider",
  "useCreateReturn",
  "useMyReturns",
  "useReturnableOrder",
  "useReturnOrders",
  "useReturnSession",
  // new API
  "ReturnsProvider",
  "ReturnsEmailStep",
  "ReturnsCodeStep",
  "ReturnsOrderList",
  "ReturnsOrderDetail",
  "ReturnsConfirmation",
  "ReturnsResult",
  "ReturnsMyReturnsList",
  "ReturnsMyReturnDetail",
  "useMyReturn",
  "ReturnsAppearanceProvider",
  "useReturnsAppearance",
  "useReturnsText",
];

const returnsEntries = [
  ["index.mjs", "esm"],
  ["returns.mjs", "esm"],
  ["index.js", "cjs"],
  ["returns.js", "cjs"],
];

for (const [file, kind] of returnsEntries) {
  const target = join(dist, file);
  const loaded =
    kind === "esm" ? await import(target) : createRequire(import.meta.url)(target);
  for (const name of returnsNames) {
    assert.equal(
      typeof loaded[name],
      "function",
      `missing returns export ${name} in dist/${file}`,
    );
  }
  assert.ok(
    loaded.Environment != null &&
      loaded.Environment.PRODUCTION === 0 &&
      loaded.Environment.TEST === 1,
    `missing Environment enum in dist/${file}`,
  );
  assert.equal(
    typeof loaded.RETURNS_SLOT_NAMES === "object" && loaded.RETURNS_SLOT_NAMES != null,
    true,
    `missing RETURNS_SLOT_NAMES in dist/${file}`,
  );
}

for (const file of ["index.d.ts", "returns.d.ts"]) {
  const text = readFileSync(join(dist, file), "utf8");
  assert.match(text, /BitsnapReturnsProps/, `dist/${file} lacks BitsnapReturnsProps`);
  assert.match(text, /BitsnapReturnsProviderProps/, `dist/${file} lacks BitsnapReturnsProviderProps`);
}

// The cart types are declared in `cart.d.ts` and re-exported by `index.d.ts`, like the catalog's.
const declaration = ["index.d.ts", "cart.d.ts"].map((file) => readFileSync(join(dist, file), "utf8")).join("\n");

assert.match(
  declaration,
  /appearance\?: CheckoutAppearance/,
  "BitsnapCartProps is missing the appearance prop",
);
assert.match(
  declaration,
  /type CheckoutAppearanceTokens = \{/,
  "CheckoutAppearanceTokens is not exported",
);
assert.match(
  declaration,
  /type CheckoutSlotName =/,
  "CheckoutSlotName is not exported",
);

const css = readFileSync(join(dist, "index.css"), "utf8");

// 1.30.0 ships the checkout rules unlayered on purpose: inside `@layer components`
// the host's own unlayered CSS beat the cart. They must be present and outside every
// `@layer` block, at any nesting depth.
/** Top-level-and-nested spans [start, end) of every `@layer <names> { ... }` block in `source`. */
function layerBlocks(source) {
  const spans = [];
  // `\b` after "layer" and `*` for the names: also matches an anonymous `@layer{`.
  const opener = /@layer\b[^{};]*\{/g;
  let match;
  while ((match = opener.exec(source))) {
    let depth = 1;
    let i = opener.lastIndex;
    for (; i < source.length && depth > 0; i += 1) {
      if (source[i] === "{") depth += 1;
      else if (source[i] === "}") depth -= 1;
    }
    spans.push([match.index, i]);
  }
  return spans;
}
{
  const checkoutRules = [...css.matchAll(/\[data-bitsnap-checkout/g)].map((m) => m.index);
  assert.ok(checkoutRules.length > 0, "checkout appearance rules are missing from the packaged CSS");
  const blocks = layerBlocks(css);
  assert.ok(blocks.length > 0, "the layer scanner found no @layer block: it would pass vacuously");
  const layered = checkoutRules.filter((at) => blocks.some(([start, end]) => at >= start && at < end));
  assert.equal(
    layered.length,
    0,
    `${layered.length} checkout rule(s) sit inside an @layer block; they must be unlayered (e.g. near: ${css.slice(layered[0] ?? 0, (layered[0] ?? 0) + 60)})`,
  );
}
assert.ok(
  !css.includes(".bitsnap-react [data-bitsnap-checkout"),
  "checkout appearance rules must not be rewritten into descendant selectors",
);
assert.ok(
  css.includes("--bitsnap-checkout-button-background"),
  "checkout tokens are missing from the packaged CSS",
);

// 1.32.0: the cart stylesheet is the hand-written `cart.css`, minified to
// `dist/cart.css` and appended to `dist/index.css` (scripts/build-cart-css.mjs).
{
  const cart = readFileSync(join(dist, "cart.css"), "utf8").trim();
  assert.ok(cart.length > 1000, "dist/cart.css is empty");
  assert.ok(css.includes(cart), "dist/cart.css is not contained verbatim in dist/index.css");
  const testimonials = readFileSync(join(dist, "testimonials.css"), "utf8").trim();
  assert.ok(testimonials.length > 1000, "dist/testimonials.css is empty");
  assert.ok(
    css.includes(testimonials),
    "dist/testimonials.css is not contained verbatim in dist/index.css",
  );
  const googleReviews = readFileSync(join(dist, "google-reviews.css"), "utf8").trim();
  assert.ok(googleReviews.length > 1000, "dist/google-reviews.css is empty");
  assert.ok(
    css.includes(googleReviews),
    "dist/google-reviews.css is not contained verbatim in dist/index.css",
  );
  assert.doesNotMatch(cart, /@layer\b/, "dist/cart.css must be unlayered");
  for (const match of cart.matchAll(/var\(\s*(--[\w-]+)/g)) {
    assert.match(match[1], /^--(bitsnap-checkout-|bsc-)/, `dist/cart.css reads ${match[1]}: no Tailwind theme variables`);
  }
  assert.ok(!cart.includes(".bitsnap-react"), "dist/cart.css must not be prefixed");
  // One checkout sheet: the firewall exists once in index.css (no second, prefixed copy).
  assert.equal(css.split("all:initial").length - 1, 1, "the cart firewall appears more than once in dist/index.css");
  assert.equal(css.indexOf(cart) > css.lastIndexOf("@layer"), true, "cart.css must come after every layered block");
}

assert.ok(
  css.includes("[data-bitsnap-returns"),
  "returns appearance rules are missing from the packaged CSS",
);
assert.ok(
  !css.includes(".bitsnap-react [data-bitsnap-returns"),
  "returns appearance rules must not be rewritten into descendant selectors",
);

// Express checkout: the two provider buttons are public, render nothing
// clickable on the server and load provider scripts only in the browser.
{
  const require = createRequire(import.meta.url);
  const { renderToString } = require("react-dom/server");
  const { createElement } = require("react");

  assert.equal(
    renderToString(createElement(built.InPostPayButton, { projectID: "p" })),
    "",
    "InPostPayButton renders on the server",
  );
  const revolutHtml = renderToString(
    createElement(built.RevolutPayButton, { projectID: "p" }),
  );
  assert.ok(
    !/<button/i.test(revolutHtml),
    "RevolutPayButton renders a clickable button before the SDK loads",
  );

  const expressBundle = readWithChunks("index.mjs");
  assert.ok(
    !/from"@inpost-pay\/widget"/.test(expressBundle.text),
    "the InPost widget is imported statically into the main entry",
  );
  assert.ok(
    /import\("@inpost-pay\/widget"\)/.test(expressBundle.text),
    "the InPost widget is not loaded lazily",
  );

  const expressDeclaration = readFileSync(join(dist, "index.d.ts"), "utf8");
  for (const name of ["InPostPayButtonProps", "RevolutPayButtonProps"]) {
    assert.match(
      expressDeclaration,
      new RegExp(name),
      `dist/index.d.ts lacks ${name}`,
    );
  }
}

console.log("packaging checks passed");
