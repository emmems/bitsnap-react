import assert from "node:assert/strict";
import { afterEach, before, test } from "node:test";
import { setupReactPage } from "../analytics/react-testing";
import type { BitsnapChatApi, ChatMessage } from "./types";

const page = setupReactPage();
let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let chat: typeof import("./index");

before(async () => {
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  chat = await import("./index");
});

afterEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  delete window.BitsnapChat;
  delete window.BitsnapChatQueue;
});

const scripts = () => [...document.querySelectorAll<HTMLScriptElement>("script")];

async function render(element: React.ReactElement) {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await React.act(async () => root.render(element));
  return {
    update: (next: React.ReactElement) => React.act(async () => root.render(next)),
    unmount: () => React.act(async () => root.unmount()),
  };
}

function fakeApi() {
  const live = new Map<number, ChatMessage>();
  const calls: unknown[][] = [];
  let sequence = 0;
  const api: BitsnapChatApi = {
    open: async (options) => { calls.push(["open", options]); },
    close: () => { calls.push(["close"]); },
    toggle: async () => { calls.push(["toggle"]); },
    showMessage: async (message) => { calls.push(["showMessage", message]); return true; },
    addMessage: (message) => {
      const key = ++sequence;
      live.set(key, message);
      return () => { live.delete(key); };
    },
    dismissMessage: () => { calls.push(["dismissMessage"]); },
    version: "test",
  };
  return { api, calls, live: () => [...live.values()], registrations: () => sequence };
}

/** What the loader does with the queue when it starts. */
function startLoader(api: BitsnapChatApi) {
  window.BitsnapChat = api;
  for (const entry of window.BitsnapChatQueue?.splice(0) ?? []) if (typeof entry === "function") entry(api);
}

test("BitsnapLiveChat adds the script once, also in StrictMode and with two instances", async () => {
  const { BitsnapLiveChat } = chat;
  const view = await render(
    <React.StrictMode>
      <BitsnapLiveChat projectKey="pk_1" locale="en" position="bottom-left" offsetBottom={72} nonce="abc" />
      <BitsnapLiveChat projectKey="pk_1" />
    </React.StrictMode>,
  );
  assert.equal(scripts().length, 1);
  const [script] = scripts();
  assert.equal(script.src, "https://bitsnap.pl/embed/v1/bitsnap-chat.js");
  assert.deepEqual({ ...script.dataset }, { bitsnapChat: "", project: "pk_1", locale: "en", position: "bottom-left", offsetBottom: "72" });
  assert.equal(script.nonce, "abc");
  await view.unmount();
  assert.equal(scripts().length, 1, "the chat stays on the page");
});

test("BitsnapLiveChat keeps out of the way of a pasted snippet or a running chat, and retries after an error", async () => {
  const { BitsnapLiveChat } = chat;
  const pasted = document.head.appendChild(document.createElement("script"));
  pasted.src = "https://bitsnap.pl/embed/v1/bitsnap-chat.js";
  await render(<BitsnapLiveChat projectKey="pk_1" />);
  assert.equal(scripts().length, 1);
  pasted.remove();
  window.BitsnapChat = fakeApi().api;
  await render(<BitsnapLiveChat projectKey="pk_1" />);
  assert.equal(scripts().length, 0);
  delete window.BitsnapChat;
  await render(<BitsnapLiveChat projectKey="pk_1" scriptUrl="https://dev.test/embed/v1/bitsnap-chat.js" />);
  assert.equal(scripts()[0].src, "https://dev.test/embed/v1/bitsnap-chat.js");
  scripts()[0].dispatchEvent(new page.win.Event("error"));
  assert.equal(scripts().length, 0);
});

test("BitsnapLiveChat adds a script with a custom address once", async () => {
  const { BitsnapLiveChat } = chat;
  const scriptUrl = "https://cdn.shop.test/chat.js";
  await render(
    <React.StrictMode>
      <BitsnapLiveChat projectKey="pk_1" scriptUrl={scriptUrl} />
      <BitsnapLiveChat projectKey="pk_1" scriptUrl={scriptUrl} />
    </React.StrictMode>,
  );
  assert.deepEqual(scripts().map((script) => script.src), [scriptUrl]);
});

test("an older cached chat script without message methods breaks nothing", async () => {
  const { LiveChatMessage, useLiveChat } = chat;
  const { open, close, toggle, version } = fakeApi().api;
  window.BitsnapChat = { open, close, toggle, version } as BitsnapChatApi;
  let controls!: ReturnType<typeof useLiveChat>;
  function Probe() {
    controls = useLiveChat();
    return <LiveChatMessage id="a" text="A" />;
  }
  const view = await render(<Probe />);
  assert.equal(await controls.showMessage({ text: "A" }), false);
  controls.dismissMessage();
  await view.unmount();
});

test("LiveChatMessage registers through the queue once and follows its props", async () => {
  const { LiveChatMessage } = chat;
  const fake = fakeApi();
  const element = (text: string) => (
    <React.StrictMode>
      <LiveChatMessage id="size" text={text} when={{ page: "/products/**", scroll: "50%" }} replies={["S", "M"]} avatar="https://cdn.shop.test/a.jpg" />
    </React.StrictMode>
  );
  const view = await render(element("Jaki rozmiar?"));
  startLoader(fake.api);
  assert.deepEqual(fake.live(), [
    { id: "size", text: "Jaki rozmiar?", when: { page: "/products/**", scroll: "50%" }, replies: ["S", "M"], avatar: "https://cdn.shop.test/a.jpg" },
  ]);
  const { registrations } = fake;
  const count = registrations();
  await view.update(element("Jaki rozmiar?"));
  assert.equal(registrations(), count, "a new object with the same content changes nothing");
  await view.update(element("Pomóc?"));
  assert.deepEqual(fake.live().map((message) => message.text), ["Pomóc?"]);
  await view.unmount();
  assert.deepEqual(fake.live(), []);
});

test("LiveChatMessage unmounted before the script loads is never registered", async () => {
  const { LiveChatMessage } = chat;
  const fake = fakeApi();
  const view = await render(<LiveChatMessage id="a" text="A" />);
  await view.unmount();
  startLoader(fake.api);
  assert.equal(fake.registrations(), 0);
});

test("useLiveChat works before and after the script loads, with stable functions", async () => {
  const { useLiveChat } = chat;
  const fake = fakeApi();
  const seen: ReturnType<typeof useLiveChat>[] = [];
  function Probe() {
    seen.push(useLiveChat());
    return null;
  }
  const view = await render(<Probe />);
  await view.update(<Probe />);
  const [controls] = seen;
  assert.ok(seen.every((value) => value === controls));
  const shown = controls.showMessage({ text: "Hej" });
  const opened = controls.open({ draft: "M" });
  assert.deepEqual(fake.calls, []);
  startLoader(fake.api);
  assert.equal(await shown, true);
  await opened;
  await controls.toggle();
  controls.dismissMessage();
  controls.close();
  assert.deepEqual(fake.calls, [
    ["showMessage", { text: "Hej" }], ["open", { draft: "M" }], ["toggle"], ["dismissMessage"], ["close"],
  ]);
});
