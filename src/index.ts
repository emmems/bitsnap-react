import "./global.css";
import "./components/returns/returns.css";
import "./components/products/products.css";

export * from "./components";

export {
  BitsnapProvider,
  createBitsnap,
  useBitsnap,
  type BitsnapClient,
  type BitsnapConfig,
  type BitsnapProviderProps,
  type StorageAdapter,
} from "./bitsnap-provider";

// Buyer chat: loaded on demand (full API in `bitsnap-react/chat`).
export { Channel, ChatThread } from "./chat/lazy";
export type {
  ChannelProps,
  ChatBuyRequest,
  ChatTexts,
  ChatThreadProps,
  ChatWidgetBaseProps,
} from "./chat";
