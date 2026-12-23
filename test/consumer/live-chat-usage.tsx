import {
  BitsnapLiveChat,
  LiveChatMessage,
  useLiveChat,
  type BitsnapLiveChatProps,
  type ChatMessage,
  type ChatMessageWhen,
} from "bitsnap-react/live-chat";

/** Consumer fixture for the shop chat and its proactive messages. */

const props: BitsnapLiveChatProps = { projectKey: "pk_live_1", locale: "pl", position: "bottom-left", offsetBottom: 64 };

const triggers: ChatMessageWhen[] = [
  {},
  { page: "/products/**" },
  { page: ["/cart", "/checkout"], delay: 8000 },
  { page: "/products/*", element: "#sizes" },
  { scroll: "50%" },
  { scroll: 1200, delay: 500 },
  { event: "shop:payment-failed" },
];

const message: ChatMessage = {
  id: "size-help",
  text: "Nie wiesz, jaki rozmiar wybrać?",
  when: triggers[3],
  frequency: "once",
  replies: ["Mam 175 cm wzrostu", "Chcę wymienić rozmiar"],
  avatar: "https://cdn.example.com/anna.jpg",
};

// @ts-expect-error one trigger per message
export const two: ChatMessageWhen = { scroll: "50%", event: "x" };
// @ts-expect-error a direct call has no trigger
export const direct = () => window.BitsnapChat?.showMessage({ text: "A", when: {} });

export function Shop() {
  const { open, showMessage, dismissMessage } = useLiveChat();
  return (
    <>
      <BitsnapLiveChat {...props} />
      <LiveChatMessage {...message} />
      <button onClick={() => void open({ draft: "Pytanie o zamówienie" })}>Napisz do nas</button>
      <button onClick={async () => { const shown: boolean = await showMessage({ text: "Pomóc?" }); if (!shown) dismissMessage(); }}>?</button>
    </>
  );
}

window.addEventListener("bitsnap:chat:message", (event) => {
  const { id, action } = event.detail;
  const known: "shown" | "opened" | "dismissed" = action;
  void [id, known];
});
