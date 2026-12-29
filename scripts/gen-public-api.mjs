#!/usr/bin/env node
/**
 * Generates `src/gen/proto/public/v1/public_api_pb.ts` from the proto of Bitsnap, without what this package never calls.
 *
 *   node scripts/gen-public-api.mjs <the proto folder of Bitsnap>
 *
 * The descriptor of the whole API is a part of every cart bundle and hardly compresses. A method stays when `src/` calls it
 * by name, and a message when such a method or an import of `src/` needs it. Fields that no kept message knows are skipped
 * by protobuf when an answer has them, so nothing else changes. Needs `protoc`.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const from = process.argv[2];
if (from == null) throw new Error("usage: node scripts/gen-public-api.mjs <proto folder>");
const root = path.resolve(import.meta.dirname, "..");
const NAME = "public/v1/public_api";

const code = readdirSync(path.join(root, "src"), { recursive: true, withFileTypes: true })
  .filter((one) => one.isFile() && /\.tsx?$/.test(one.name) && !path.join(one.parentPath, "/").includes("/src/gen/"))
  .map((one) => readFileSync(path.join(one.parentPath, one.name), "utf8"))
  .join("\n");
const isNamed = (name) => new RegExp(`\\b${name}\\b`).test(code);

const work = mkdtempSync(path.join(tmpdir(), "public-api-"));
try {
  cpSync(from, path.join(work, "proto"), { recursive: true });
  const file = path.join(work, "proto", `${NAME}.proto`);
  let proto = readFileSync(file, "utf8");

  const rpcs = [];
  proto = proto.replace(/(?:^ +\/\/[^\n]*\n)*^ +rpc (\w+) *\(([\w.]+)\)\s*returns\s*\((?:stream )?([\w.]+)\)[^\n]*\n/gm, (all, name, asks, answers) => {
    if (!isNamed(name[0].toLowerCase() + name.slice(1))) return "";
    rpcs.push(asks, answers);
    return all;
  });

  // The top-level messages and enums, with the comment above them.
  const blocks = new Map();
  for (const { index, 1: comment, 2: name } of proto.matchAll(/^((?:\/\/[^\n]*\n)*)(?:message|enum) (\w+) *\{/gm)) {
    let depth = 0;
    let end = proto.indexOf("{", index + comment.length);
    do depth += { "{": 1, "}": -1 }[proto[end++]] ?? 0;
    while (depth > 0);
    blocks.set(name, proto.slice(index, end));
  }
  const kept = new Set();
  const keep = (name) => {
    if (kept.has(name) || !blocks.has(name)) return;
    kept.add(name);
    for (const [word] of blocks.get(name).matchAll(/\b[A-Z]\w+/g)) keep(word);
  };
  for (const name of blocks.keys()) if (rpcs.includes(name) || new RegExp(`\\b${name}(?:Schema|_\\w+)?\\b`).test(code)) keep(name);
  for (const [name, block] of blocks) if (!kept.has(name)) proto = proto.replace(block, "");
  writeFileSync(file, proto);

  execFileSync(
    "protoc",
    ["-I", "proto", `--plugin=protoc-gen-es=${root}/node_modules/.bin/protoc-gen-es`, "--es_out=.", "--es_opt=target=ts", `proto/${NAME}.proto`],
    { cwd: work, stdio: "inherit" },
  );
  cpSync(path.join(work, `${NAME}_pb.ts`), path.join(root, "src/gen/proto", `${NAME}_pb.ts`));
  console.log(`${rpcs.length / 2} methods, ${kept.size} of ${blocks.size} messages`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
