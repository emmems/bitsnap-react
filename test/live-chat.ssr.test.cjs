const assert = require("node:assert/strict");
const { test } = require("node:test");
const React = require("react");
const { renderToString } = require("react-dom/server");

// Real server conditions: Node without a `window`.
for (const [format, load] of [
  ["CommonJS", async () => require("../dist/live-chat.js")],
  ["ESM", () => import("../dist/live-chat.mjs")],
]) {
  test(`live chat renders nothing on the server and its controls are safe there (${format})`, async () => {
    assert.equal(typeof window, "undefined");
    const { BitsnapLiveChat, LiveChatMessage, useLiveChat } = await load();
    let controls;
    function Page() {
      controls = useLiveChat();
      return React.createElement("main", null,
        React.createElement(BitsnapLiveChat, { projectKey: "pk_1" }),
        React.createElement(LiveChatMessage, { id: "a", text: "A", when: { page: "/" } }));
    }
    assert.equal(renderToString(React.createElement(Page)), "<main></main>");
    assert.equal(await controls.showMessage({ text: "A" }), false);
    await controls.open();
    await controls.toggle();
    controls.close();
    controls.dismissMessage();
  });
}
