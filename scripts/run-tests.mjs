// Unit-test runner behind `pnpm test`.
//
//   node scripts/run-tests.mjs <test entry files...>
//
// 1. Bundles the entry files with tsup into a directory that belongs to this
//    run alone (`.test-dist/run-<id>/`), so two `pnpm test` runs in one
//    worktree cannot overwrite each other's files, and it lists exactly the
//    built files (no glob over a shared directory).
// 2. Runs `node --test --test-force-exit` (spec output, as before). Cause of
//    the "missing tests, fail 0" runs: force-exit let a test-file process
//    exit before its last results reached the runner. scripts/test-flush-exit.mjs
//    makes it drain stdout first.
// 3. Guard: fails the run if any entry did not build, or if any built file
//    reported no tests of its own (see scripts/test-tally-reporter.mjs).
// 4. Limits: a test file that takes more than MAX_FILE_MB or MAX_FILE_SECONDS
//    is killed and the run fails with its name. They are checked from here
//    because a file stuck in synchronous code cannot stop itself, and Node's
//    own heap limit does not hold: `assert.equal(element, undefined)` on a DOM
//    element, when it fails, prints the whole React tree and once took 40 GB.
//
// The bundles stay inside the package (not in the OS temp dir) because the
// `--external jsdom` import must resolve from node_modules.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// The largest file needs about 0.5 GB and 30 s.
const MAX_FILE_MB = Number(process.env.TEST_MAX_FILE_MB) || 2048;
const MAX_FILE_SECONDS = Number(process.env.TEST_MAX_FILE_SECONDS) || 300;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const entries = process.argv.slice(2);
if (entries.length === 0) {
  console.error('run-tests: no test entry files given');
  process.exit(2);
}

const runId = `run-${process.pid}-${randomBytes(3).toString('hex')}`;
const outDir = join(root, '.test-dist', runId);
const tallyFile = join(root, '.test-dist', `${runId}.tally.json`);

const cleanup = () => {
  rmSync(outDir, { recursive: true, force: true });
  rmSync(tallyFile, { force: true });
};
let stopTests = async () => {};
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await stopTests();
    cleanup();
    process.exit(130);
  });
}

function finish(code, message) {
  if (message) console.error(`\nrun-tests: ${message}`);
  cleanup();
  process.exit(code);
}

mkdirSync(outDir, { recursive: true });

// 1. Build.
const build = spawnSync(
  join(root, 'node_modules', '.bin', 'tsup'),
  [...entries, '--format', 'esm', '--out-dir', outDir, '--no-config', '--external', 'jsdom', '--silent'],
  { cwd: root, stdio: 'inherit' },
);
if (build.status !== 0) finish(build.status ?? 1, 'tsup failed');

// tsup keeps each entry's path below the entries' deepest shared directory.
const entryDirs = entries.map((e) => dirname(e).split('/'));
let shared = entryDirs[0];
for (const parts of entryDirs) {
  let i = 0;
  while (i < shared.length && i < parts.length && shared[i] === parts[i]) i++;
  shared = shared.slice(0, i);
}
const built = entries.map((entry) => {
  const rel = relative(shared.join('/'), entry).replace(/\.tsx?$/, '.mjs');
  return { entry, file: join(outDir, ...rel.split('/')) };
});
const notBuilt = built.filter((b) => !existsSync(b.file));
if (notBuilt.length > 0) {
  finish(1, `tsup produced no output for:\n  ${notBuilt.map((b) => b.entry).join('\n  ')}`);
}

// 2. Run.
const test = spawn(
  process.execPath,
  [
    '--test',
    '--test-force-exit',
    '--import=./scripts/test-flush-exit.mjs',
    '--test-reporter=./scripts/test-tally-reporter.mjs', // spec output + per-file tally
    '--test-reporter-destination=stdout',
    ...built.map((b) => b.file),
  ],
  { cwd: root, stdio: 'inherit', env: { ...process.env, TEST_TALLY_FILE: tallyFile } },
);

/** The test files running now: `node --test` starts one child process per file. */
const runningFiles = () =>
  new Promise((done) => {
    execFile('ps', ['-A', '-ww', '-o', 'pid=,ppid=,rss=,args='], { maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      const files = [];
      for (const line of error ? [] : stdout.split('\n')) {
        const [, pid, ppid, rss, args] = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? [];
        const file = Number(ppid) === test.pid && built.find((b) => args.trimEnd().endsWith(b.file));
        if (file) files.push({ pid: Number(pid), mb: Number(rss) / 1024, entry: file.entry });
      }
      done(files);
    });
  });
const kill = (pid) => {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // It has just ended.
  }
};
stopTests = async () => {
  const files = await runningFiles();
  test.kill('SIGKILL');
  for (const { pid } of files) kill(pid);
};

const startedAt = new Map();
const overLimit = new Map();
const testStatus = await new Promise((done) => {
  let watch;
  const check = async () => {
    for (const { pid, mb, entry } of await runningFiles()) {
      if (!startedAt.has(pid)) startedAt.set(pid, Date.now());
      const seconds = (Date.now() - startedAt.get(pid)) / 1000;
      if (mb <= MAX_FILE_MB && seconds <= MAX_FILE_SECONDS) continue;
      overLimit.set(entry, mb > MAX_FILE_MB ? `more than ${MAX_FILE_MB} MB of memory` : `more than ${MAX_FILE_SECONDS} s`);
      kill(pid);
    }
    watch = setTimeout(check, 500);
  };
  watch = setTimeout(check, 500);
  test.on('error', () => done(1));
  test.on('close', (code) => {
    clearTimeout(watch);
    done(code ?? 1);
  });
});
if (overLimit.size > 0) {
  finish(
    1,
    `stopped ${overLimit.size} test file(s) that went over a limit:\n  ` +
      [...overLimit].map(([entry, why]) => `${entry} (${why})`).join('\n  ') +
      `\nOften a failing assert that prints a DOM element: compare it yourself, as in assert.ok(button() === undefined).`,
  );
}

// 3. Guard.
let tally;
try {
  tally = JSON.parse(readFileSync(tallyFile, 'utf8'));
} catch {
  finish(1, 'no per-file tally was written; the test run did not finish');
}
// A file is lost if it has no tally, ran no tests, never emitted its own
// `test:summary` (its process exited early), or the summary counts more tests
// than were tallied (it lost results it had reported).
const silent = built.filter((b) => {
  const t = tally[b.file];
  return !t || t.tests === 0 || typeof t.summary !== 'number' || t.summary > t.tests;
});
if (silent.length > 0) {
  finish(
    1,
    `${silent.length} test file(s) ran no tests or lost results (empty, truncated, exited early or broken module). ` +
      `The count above is missing them even though nothing failed:\n  ` +
      silent
        .map((b) => {
          const t = tally[b.file];
          return t ? `${b.entry} (tallied ${t.tests}, summary ${t.summary ?? 'none'})` : b.entry;
        })
        .join('\n  '),
  );
}
const total = Object.values(tally).reduce((sum, f) => sum + f.tests, 0);
console.log(`run-tests: ${built.length} files, every one ran tests (${total} tests)`);
finish(testStatus);
