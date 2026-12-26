const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { gzipSync } = require("node:zlib");
const { version } = require("../package.json");

/** The whole search with its styles, markup and both languages. */
const LIMIT = 17.5 * 1024;

test("the search script is one small file without React", () => {
  const script = readFileSync("dist/embed/bitsnap-search.js");
  const text = script.toString();
  const size = gzipSync(script, { level: 9 }).length;
  assert.ok(size <= LIMIT, `${size} B gzip (limit ${LIMIT})`);
  assert.doesNotMatch(text, /\brequire\(|\bimport\s*[("{*]|\bfrom\s*["']/);
  assert.ok(!text.includes("react-dom"));
  assert.ok(!text.includes("__SECRET_INTERNALS") && !text.includes("__CLIENT_INTERNALS"));
  assert.ok(text.includes(JSON.stringify(version)));
  assert.match(text, /BitsnapSearch\b/);
});
