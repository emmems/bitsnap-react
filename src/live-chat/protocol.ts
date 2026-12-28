import type { ChatMessage, ChatOpenOptions } from "./types";

export const PROTOCOL = 1;

export type ChatConfig = {
  enabled: boolean;
  projectId: string;
  chatUrl: string;
  challengeOrigin: string;
  captchaContext: string;
  texts: {
    greeting: string;
    shopName?: string;
    /** Ready messages under the greeting. A click sends the text as the visitor's first message. */
    suggestions?: string[];
  };
  look: {
    accent: string;
    position: "bottom-left" | "bottom-right";
    theme: "light" | "dark" | "auto";
    /** `https://` address of the shop's avatar. Any other value is ignored. */
    avatarUrl?: string;
    logoUrl?: string | null;
    /** Corner radius of the shop's branding in px. 0: sharp corners. Without it the chat keeps its own (12). */
    radius?: number;
  };
  agent?: { enabled: boolean; uploads: boolean; analysis: boolean; version: number };
  privacyUrl?: string | null;
  contactEmail?: string | null;
  origins: string[];
  limits: { messageMax: number };
};

export type VisitorSession = {
  token: string;
  expiresAt: number;
  email?: string;
  verified?: boolean;
  verifiedEmail?: string;
  skipEmail?: boolean;
};

export type PanelOptions = {
  protocol: number;
  root: ShadowRoot;
  target: HTMLElement;
  apiOrigin: string;
  projectKey: string;
  locale: "pl" | "en";
  config: ChatConfig;
  preview?: boolean;
  mode?: "page";
  session?: VisitorSession;
  shopUrl?: string;
  nonce?: string;
  close(): void;
  clearBadge(): void;
};

/** `seen`: the message comes from a bubble the visitor has just answered, so the panel shows it without typing dots. */
export type PanelHandoff = ChatOpenOptions & { seen?: boolean };
/** `open` on an open panel only applies the hand-off. */
export type Panel = { open(handoff?: PanelHandoff): void; close(): void };
export type PanelModule = { protocol: number; mount(options: PanelOptions): Panel | undefined };

/** What the loader lends the lazy message runtime (`bitsnap-chat-message.js`). */
export type MessageContext = {
  protocol: number;
  root: ShadowRoot;
  launcher: HTMLElement;
  projectKey: string;
  locale: "pl" | "en";
  preview: boolean;
  nonce?: string;
  /** The current config: the dashboard preview replaces it. */
  config(): ChatConfig;
  opened(): boolean;
  unread(): boolean;
  /**
   * Helpers the loader already carries. One storage module also means one
   * in-memory fallback when the browser blocks storage.
   */
  tools: {
    read(key: string, tab?: boolean): string | null;
    write(key: string, value: string | null, tab?: boolean): void;
    loadSession(project: string): VisitorSession | undefined;
    /** Sets `data-dark` and the accent variables of the current look. */
    paint(element: HTMLElement): void;
  };
  /** Loads the panel script early, so a click opens it without a wait. */
  prefetch(): void;
  open(handoff: ChatOpenOptions): void;
};
export type MessageRuntime = {
  /** Shows a message now. `false` when the panel is open or a reply is unread. */
  show(message: Omit<ChatMessage, "when" | "id"> & { id?: string }): boolean;
  /** Arms the triggers of a message. The returned function disarms them. */
  add(message: ChatMessage): () => void;
  /** Hides the visible message and returns its text. Without an action it leaves silently. */
  close(action?: "opened" | "dismissed"): string | undefined;
};
export type MessageModule = { protocol: number; mount(context: MessageContext): MessageRuntime | undefined };

declare global {
  interface Window {
    BitsnapChatPanel?: PanelModule;
    BitsnapChatMessage?: MessageModule;
  }
}
