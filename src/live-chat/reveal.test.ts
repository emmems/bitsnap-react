import assert from "node:assert/strict";
import { test } from "node:test";
import { createRevealQueue, MAX_STEPS, MIN_DOTS, REPLY_DELAY, type Entry } from "./panel/reveal";
import { setupChatPage } from "./testing";

const own = (id: string): Entry => ({ id, from: "own" });
const agent = (id: string): Entry => ({ id, from: "agent" });
const shop = (id: string): Entry => ({ id, from: "shop" });
const empty = (id: string): Entry => ({ id, from: undefined });

function setup(t: { after(fn: () => void): void }) {
  const page = setupChatPage(t);
  let hidden = false;
  let changes = 0;
  const queue = createRevealQueue({ paused: () => hidden, changed: () => { changes++; } });
  /** The ids that wait. */
  const held = (...ids: string[]) => ids.filter(queue.held);
  return { page, queue, held, changes: () => changes, hide(value: boolean) { hidden = value; queue.wake(); } };
}

/** An open conversation in which the visitor has just sent `me`. */
function asked(t: { after(fn: () => void): void }) {
  const all = setup(t);
  all.queue.sync([shop("old")]);
  all.queue.act();
  all.queue.enter("me");
  return all;
}

test("an instant reply waits at least 500 ms from the visitor's action and enters once", (t) => {
  assert.ok(REPLY_DELAY >= 500);
  const { page, queue, changes } = asked(t);
  page.advance(50);
  queue.sync([shop("old"), own("me"), agent("reply")]);
  assert.ok(queue.held("reply"));
  assert.equal(queue.typing(), "agent");
  assert.equal(queue.held("me"), false);
  assert.ok(queue.entered("me"));
  // The same answer again neither shows nor restarts the wait.
  page.advance(300);
  queue.sync([shop("old"), own("me"), agent("reply")]);
  page.advance(REPLY_DELAY - 351);
  assert.ok(queue.held("reply"));
  assert.equal(changes(), 0);
  page.advance(1);
  assert.equal(queue.held("reply"), false);
  assert.equal(queue.typing(), undefined);
  assert.equal(changes(), 1);
  assert.equal(queue.entered("reply"), true);
  assert.equal(queue.entered("reply"), false);
  assert.equal(queue.entered("old"), false);
  assert.equal(page.timers.size, 0);
});

test("dots never flicker for a reply that is almost due", (t) => {
  const { page, queue } = asked(t);
  page.advance(REPLY_DELAY - 10);
  queue.sync([shop("old"), own("me"), shop("reply")]);
  page.advance(MIN_DOTS - 1);
  assert.equal(queue.typing(), "shop");
  page.advance(1);
  assert.equal(queue.typing(), undefined);
});

test("a slow reply and one nobody asked for appear at once, the next one follows after a pause", (t) => {
  const { page, queue, held } = asked(t);
  page.advance(2500);
  queue.sync([shop("old"), own("me"), agent("a"), agent("b")]);
  assert.deepEqual(held("a", "b"), ["b"]);
  assert.ok(queue.entered("a"));
  page.advance(REPLY_DELAY);
  assert.deepEqual(held("a", "b"), []);
  // The pause also holds between two answers of the server.
  page.advance(100);
  queue.sync([own("me"), agent("a"), agent("b"), shop("c")]);
  assert.ok(queue.held("c"));
  page.advance(REPLY_DELAY - 100);
  assert.equal(queue.held("c"), false);
});

test("after a long absence only the last replies come one by one", (t) => {
  const { page, queue, held } = setup(t);
  queue.sync([shop("old")]);
  const ids = ["1", "2", "3", "4", "5", "6"];
  queue.sync([shop("old"), ...ids.map(shop)]);
  const steps = [held(...ids).length];
  while (held(...ids).length) {
    page.advance(REPLY_DELAY);
    steps.push(held(...ids).length);
  }
  assert.deepEqual(steps, [3, 2, 1, 0]);
  assert.equal(steps.length, MAX_STEPS);
});

test("history never waits or moves: the first list, earlier pages and another conversation", (t) => {
  const { queue, held, page } = setup(t);
  const still = (...ids: string[]) => {
    assert.deepEqual(held(...ids), []);
    assert.ok(ids.every((id) => !queue.entered(id)), ids.join());
  };
  queue.sync([shop("b"), agent("c")]);
  still("b", "c");
  queue.sync([shop("a"), own("a2"), shop("b"), agent("c")]);
  still("a", "a2");
  queue.rehydrate();
  queue.sync([shop("x"), agent("y")]);
  still("x", "y");
  queue.reset();
  queue.sync([shop("b"), agent("c")]);
  still("b", "c");
  assert.equal(page.timers.size, 0);
});

test("a message sent before the first list splits it into history and new replies", (t) => {
  const { queue, held } = setup(t);
  queue.act();
  queue.enter("me");
  queue.sync([shop("a"), agent("b"), own("me"), agent("reply")]);
  assert.deepEqual(held("a", "b", "me", "reply"), ["reply"]);
  assert.equal(queue.entered("a"), false);
});

test("an empty message makes no dots, and one deleted while it waits leaves the queue", (t) => {
  const { page, queue, held } = asked(t);
  queue.sync([shop("old"), own("me"), empty("nothing")]);
  assert.equal(queue.typing(), undefined);
  queue.sync([shop("old"), own("me"), empty("nothing"), agent("a"), shop("b")]);
  queue.sync([shop("old"), own("me"), empty("a"), shop("b")]);
  assert.deepEqual(held("a", "b"), ["b"]);
  assert.equal(queue.typing(), "shop");
  queue.sync([shop("old"), own("me")]);
  assert.equal(queue.typing(), undefined);
  assert.equal(page.timers.size, 0);
});

test("the next message of the visitor releases the replies to the previous one", (t) => {
  const { page, queue, held, changes } = asked(t);
  queue.sync([shop("old"), own("me"), agent("a"), agent("b")]);
  queue.act();
  assert.deepEqual(held("a", "b"), []);
  assert.equal(changes(), 1);
  assert.equal(page.timers.size, 0);
  queue.sync([own("me"), agent("a"), agent("b"), agent("c")]);
  page.advance(REPLY_DELAY - 1);
  assert.ok(queue.held("c"), "the wait starts again");
});

test("a late timer on a busy page still shows one reply at a time", (t) => {
  const { page, queue, held } = asked(t);
  queue.sync([shop("old"), own("me"), agent("a"), agent("b")]);
  const [{ run }] = [...page.timers.values()] as [{ run: () => void }];
  page.timers.clear();
  page.advance(REPLY_DELAY + 700);
  run();
  assert.deepEqual(held("a", "b"), ["b"]);
  page.advance(REPLY_DELAY - 1);
  assert.ok(queue.held("b"));
  page.advance(1);
  assert.deepEqual(held("a", "b"), []);
});

test("a hidden tab stops the timer and the dots, and the return shows what is due", (t) => {
  const { page, queue, held, hide, changes } = asked(t);
  queue.sync([shop("old"), own("me"), agent("a"), agent("b"), agent("c")]);
  hide(true);
  assert.equal(page.timers.size, 0);
  assert.equal(queue.typing(), undefined);
  queue.sync([shop("old"), own("me"), agent("a"), agent("b"), agent("c")]);
  page.advance(REPLY_DELAY * 2);
  assert.deepEqual(held("a", "b", "c"), ["a", "b", "c"]);
  hide(false);
  assert.deepEqual(held("a", "b", "c"), ["c"]);
  assert.equal(changes(), 1);
  assert.equal(queue.typing(), "agent");
  page.advance(REPLY_DELAY);
  assert.deepEqual(held("a", "b", "c"), []);
});

test("a system clock set back does not hold a reply", (t) => {
  const { page, queue } = asked(t);
  const now = Date.now;
  Date.now = () => now() - 3_600_000;
  queue.sync([shop("old"), own("me"), agent("reply")]);
  page.advance(REPLY_DELAY);
  assert.equal(queue.held("reply"), false);
});

test("reset leaves nothing hidden and no timer", (t) => {
  const { page, queue, held, changes } = asked(t);
  queue.sync([shop("old"), own("me"), agent("a"), agent("b")]);
  queue.reset();
  assert.deepEqual(held("a", "b"), []);
  assert.equal(queue.typing(), undefined);
  assert.equal(page.timers.size, 0);
  assert.equal(changes(), 0);
});
