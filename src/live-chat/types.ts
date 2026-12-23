/** Public types of the live chat: the script API and `bitsnap-react/live-chat`. */

export type ChatMessageWhen = {
  /**
   * Path or paths where the message may appear. `*` matches one path segment,
   * `**` matches any depth. Combines with every trigger below.
   */
  page?: string | string[];
  /**
   * Milliseconds to wait: from entering the page, or from the moment the
   * trigger fired. Without a trigger the default is 5000.
   */
  delay?: number;
} & (
  | {
      /** CSS selector. Fires after the element was visible for 600 ms. */
      element: string;
    }
  | {
      /** Scroll depth: `"50%"` of the page, or pixels from the top. */
      scroll: `${number}%` | number;
    }
  | {
      /** Name of an event on `window`. Its `detail` is never read. */
      event: string;
    }
  // No trigger: the delay alone decides. (`Record<string, never>` would refuse `page` and `delay`.)
  | { element?: undefined; scroll?: undefined; event?: undefined }
);

export type ChatMessage = {
  /** Stable name. Frequency and analytics events use it. */
  id: string;
  /** Plain text. Markup is shown as typed. */
  text: string;
  when?: ChatMessageWhen;
  /** `session` (default): once per browser tab. `once`: once per browser. `always`: on each trigger. */
  frequency?: "session" | "once" | "always";
  /** Milliseconds on screen, `0` = until closed. Default 12000, or 0 with `replies`. */
  duration?: number;
  /** Up to two ready answers of up to 40 characters. A click puts one in the composer and does not send it. */
  replies?: string[];
  /** `https://` address of a picture beside this message, instead of the shop's avatar. Any other value is ignored. */
  avatar?: string;
};

export type ChatOpenOptions = {
  /** Replaces the greeting for this visit. The shop does not see it. */
  message?: string;
  /** Prefills an empty composer. The visitor sends it. */
  draft?: string;
};

export type ChatShowMessage = Omit<ChatMessage, "when" | "id"> & { id?: string };

export type BitsnapChatApi = {
  open(options?: ChatOpenOptions): Promise<void>;
  close(): void;
  toggle(): Promise<void>;
  /** Shows a message now. Resolves to `false` when it could not be shown. */
  showMessage(message: ChatShowMessage): Promise<boolean>;
  /** Registers a message with its trigger. Returns a function that removes it. */
  addMessage(message: ChatMessage): () => void;
  /** Hides the visible message. */
  dismissMessage(): void;
  version: string;
};

/** A call made before the script loaded: `["showMessage", {...}]`, or a function that gets the API. */
export type BitsnapChatQueueEntry =
  | ["open", ChatOpenOptions?]
  | ["close" | "toggle" | "dismissMessage"]
  | ["showMessage", ChatShowMessage]
  | ["addMessage", ChatMessage]
  | ((api: BitsnapChatApi) => void);

/** `detail` of the `bitsnap:chat:message` event on `window`. It never carries the text. */
export type ChatMessageEventDetail = { id: string; action: "shown" | "opened" | "dismissed" };

declare global {
  interface Window {
    BitsnapChat?: BitsnapChatApi;
    BitsnapChatQueue?: BitsnapChatQueueEntry[];
  }
  interface WindowEventMap {
    "bitsnap:chat:message": CustomEvent<ChatMessageEventDetail>;
  }
}
