import { useEffect, useRef } from "react";
import type { BitsnapChatApi, ChatMessage, ChatOpenOptions, ChatShowMessage } from "./types";

const SCRIPT = "https://bitsnap.pl/embed/v1/bitsnap-chat.js";

/** Runs now when the chat script is on the page, otherwise as soon as it loads. */
function withChat(run: (api: BitsnapChatApi) => void) {
  if (typeof window === "undefined") return;
  if (window.BitsnapChat) run(window.BitsnapChat);
  else (window.BitsnapChatQueue ??= []).push(run);
}

export type BitsnapLiveChatProps = {
  /** Public project key from the chat settings. */
  projectKey: string;
  /** Default: the page's `lang`, then the browser language. */
  locale?: "pl" | "en";
  /** Default: the shop's setting. */
  position?: "bottom-left" | "bottom-right";
  /** Extra pixels below the chat button, for example above a sticky bar. */
  offsetBottom?: number;
  /** Another host of `bitsnap-chat.js`. The chat uses the API of the same origin. */
  scriptUrl?: string;
  /** CSP nonce for the script and the styles of the chat. */
  nonce?: string;
};

/**
 * Loads the shop's chat once per page. Renders nothing itself: the button and
 * the panel live in a Shadow DOM, and they stay when this component unmounts.
 */
export function BitsnapLiveChat({ projectKey, locale, position, offsetBottom, scriptUrl = SCRIPT, nonce }: BitsnapLiveChatProps): null {
  const initial = useRef({ locale, position, offsetBottom, nonce });
  useEffect(() => {
    if (!projectKey || window.BitsnapChat || document.querySelector('script[data-bitsnap-chat],script[src*="/bitsnap-chat.js"]')) return;
    const { locale, position, offsetBottom, nonce } = initial.current;
    const script = document.createElement("script");
    script.src = scriptUrl;
    script.async = true;
    // Found again under any `scriptUrl`.
    script.dataset.bitsnapChat = "";
    script.dataset.project = projectKey;
    if (locale) script.dataset.locale = locale;
    if (position) script.dataset.position = position;
    if (offsetBottom) script.dataset.offsetBottom = String(offsetBottom);
    if (nonce) script.nonce = nonce;
    // Lets a later mount try again.
    script.onerror = () => script.remove();
    document.head.append(script);
  }, [projectKey, scriptUrl]);
  return null;
}

export type LiveChatMessageProps = ChatMessage;

/** Registers a proactive message while it is mounted. Renders nothing itself. */
export function LiveChatMessage({ id, text, when, frequency, duration, replies, avatar }: LiveChatMessageProps): null {
  // A string key: inline `when` and `replies` do not register the message again on each render.
  const message = JSON.stringify({ id, text, when, frequency, duration, replies, avatar });
  useEffect(() => {
    let remove: (() => void) | undefined;
    let unmounted = false;
    withChat((api) => { if (!unmounted) remove = api.addMessage?.(JSON.parse(message)); });
    return () => { unmounted = true; remove?.(); };
  }, [message]);
  return null;
}

export type LiveChatControls = Pick<BitsnapChatApi, "open" | "close" | "toggle" | "showMessage" | "dismissMessage">;

const onServer = () => typeof window === "undefined";
// A cached older script has no message methods: `?.` makes those calls do nothing.
const controls: LiveChatControls = {
  open: (options?: ChatOpenOptions) => onServer() ? Promise.resolve()
    : new Promise((resolve) => withChat((api) => resolve(api.open(options)))),
  close: () => withChat((api) => api.close()),
  toggle: () => onServer() ? Promise.resolve()
    : new Promise((resolve) => withChat((api) => resolve(api.toggle()))),
  showMessage: (message: ChatShowMessage) => onServer() ? Promise.resolve(false)
    : new Promise((resolve) => withChat((api) => resolve(api.showMessage ? api.showMessage(message) : false))),
  dismissMessage: () => withChat((api) => api.dismissMessage?.()),
};

/**
 * Controls of the chat. The functions never change between renders. A call made
 * before the script loads waits for it.
 */
export function useLiveChat(): LiveChatControls {
  return controls;
}
