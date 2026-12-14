// Builds the cart stylesheet (PLAN D5, part 2 step 7a).
//
//   node scripts/build-cart-css.mjs        (also run by tsup's onSuccess)
//
// 1. Minifies the hand-written `src/components/checkout/cart.css` with esbuild
//    into `dist/cart.css`. No Tailwind, no PostCSS, no `.bitsnap-react` prefix:
//    the file's own selectors are its scope.
// 2. Appends the same text to `dist/index.css`, before its source-map comment,
//    so main-entry users get the cart look without a new import. It is not
//    `@import`ed from `global.css`, because the prefixer would rewrite its
//    selectors and the two files would differ. `check-size.mjs` and
//    `test:package` check that `dist/cart.css` is contained verbatim in
//    `dist/index.css`.
//
// `src/components/testimonials/testimonials.css` is built the same way into
// `dist/testimonials.css` (`bitsnap-react/testimonials.css`, since 1.43.0), and
// `src/components/google-reviews/google-reviews.css` into
// `dist/google-reviews.css` (`bitsnap-react/google-reviews.css`, since 1.44.0).
//
// Idempotent: each appended block sits between START and END markers and is
// replaced on every run, so a changed `cart.css` never leaves an old copy.
import { transform } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_MAP_COMMENT = /\n?\/\*# sourceMappingURL=[^*]*\*\/\s*$/;

/**
 * Hand-written stylesheets: each is minified to its own `dist/<name>.css` and
 * appended to `dist/index.css` between its own markers.
 */
const STYLESHEETS = [
  { name: "cart", source: "src/components/checkout/cart.css" },
  { name: "testimonials", source: "src/components/testimonials/testimonials.css" },
  { name: "google-reviews", source: "src/components/google-reviews/google-reviews.css" },
];

async function minify(root, source) {
  const { code } = await transform(readFileSync(join(root, source), "utf8"), {
    loader: "css",
    minify: true,
    // Keep modern syntax as written (`inset`, `dvh` after its `vh` fallback, `:where()`).
    target: "esnext",
  });
  return code.trim();
}

/** Replaces (or adds) the block between `start` and `end` at the end of `index`. */
function appendBlock(index, start, end, css) {
  const from = index.indexOf(start);
  const to = index.indexOf(end);
  if (from !== -1 && to > from) {
    index = index.slice(0, from) + index.slice(to + end.length);
  }
  const comment = SOURCE_MAP_COMMENT.exec(index);
  const head = comment ? index.slice(0, comment.index) : index.replace(/\s*$/, "");
  const tail = comment ? `\n${comment[0].trim()}\n` : "\n";
  return `${head.replace(/\s*$/, "")}\n${start}\n${css}\n${end}${tail}`;
}

export async function buildCartCss(root = resolve(dirname(fileURLToPath(import.meta.url)), "..")) {
  const indexPath = join(root, "dist/index.css");
  let index = readFileSync(indexPath, "utf8");
  for (const sheet of STYLESHEETS) {
    const css = await minify(root, sheet.source);
    writeFileSync(join(root, `dist/${sheet.name}.css`), `${css}\n`);
    index = appendBlock(
      index,
      `/* bitsnap-${sheet.name}:start */`,
      `/* bitsnap-${sheet.name}:end */`,
      css,
    );
  }
  writeFileSync(indexPath, index);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildCartCss();
}
