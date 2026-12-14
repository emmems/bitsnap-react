import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import {
  createBitsnap,
  noopStorage,
  type BitsnapClient,
  type BitsnapConfig,
  type StorageAdapter,
} from "@bitsnap/core";
import { CLIENT_HEADER_VALUE } from "./lib/client-header";
import { HOST } from "./components/checkout/constants";
import { getLocale } from "./components/checkout/locale";
import { getProjectID } from "./components/checkout/CartProvider";

export type { BitsnapClient, BitsnapConfig, StorageAdapter };
export { createBitsnap };

export type BitsnapProviderConfigProps = {
  client?: undefined;
  projectId: string;
  host?: string;
  locale?: string;
  storage?: StorageAdapter | null;
  storageKeyPrefix?: string;
  children: ReactNode;
};

export type BitsnapProviderClientProps = {
  client: BitsnapClient;
  projectId?: never;
  host?: never;
  locale?: never;
  storage?: never;
  storageKeyPrefix?: never;
  children: ReactNode;
};

export type BitsnapProviderProps =
  | BitsnapProviderClientProps
  | BitsnapProviderConfigProps;

const BitsnapContext = createContext<BitsnapClient | null>(null);

type DefaultClientEntry = {
  projectId: string;
  host: string;
  locale: string;
  client: BitsnapClient;
};

let defaultClientEntry: DefaultClientEntry | null = null;

const pendingDestroys = new WeakMap<BitsnapClient, { cancelled: boolean }>();

function cancelPendingDestroy(client: BitsnapClient): void {
  const pending = pendingDestroys.get(client);
  if (pending) {
    pending.cancelled = true;
    pendingDestroys.delete(client);
  }
}

function scheduleDestroy(client: BitsnapClient): void {
  cancelPendingDestroy(client);
  const token = { cancelled: false };
  pendingDestroys.set(client, token);
  queueMicrotask(() => {
    if (!token.cancelled) {
      pendingDestroys.delete(client);
      client.destroy();
    }
  });
}

function safeGetProjectID(): string | undefined {
  try {
    return getProjectID();
  } catch {
    return undefined;
  }
}

/**
 * Lazily returns a default `BitsnapClient` wired to the legacy global
 * configuration (`setProjectID`, `setCustomHost`, `setLocale`).
 * Recreates the client if any of those global settings change.
 */
export function getDefaultBitsnapClient(): BitsnapClient {
  const projectId = safeGetProjectID();
  if (!projectId) {
    throw new Error(
      'Bitsnap projectId is not configured. Wrap your tree in <BitsnapProvider projectId="..."> or call setProjectID(...).',
    );
  }
  const host = HOST;
  const locale = getLocale();

  if (typeof window === "undefined") {
    return createBitsnap({
      projectId,
      host,
      locale,
      storage: noopStorage,
      clientTag: CLIENT_HEADER_VALUE,
    });
  }

  if (
    defaultClientEntry &&
    defaultClientEntry.projectId === projectId &&
    defaultClientEntry.host === host &&
    defaultClientEntry.locale === locale
  ) {
    return defaultClientEntry.client;
  }

  const previous = defaultClientEntry?.client;
  const client = createBitsnap({
    projectId,
    host,
    locale,
    clientTag: CLIENT_HEADER_VALUE,
  });
  defaultClientEntry = { projectId, host, locale, client };
  if (previous) {
    scheduleDestroy(previous);
  }
  return client;
}

/** Resets the lazy default client (primarily for tests). */
export function resetDefaultBitsnapClient(): void {
  if (defaultClientEntry) {
    cancelPendingDestroy(defaultClientEntry.client);
    defaultClientEntry.client.destroy();
    defaultClientEntry = null;
  }
}

/**
 * Provides an isolated `@bitsnap/core` `BitsnapClient` to descendant components.
 * Pass either an existing `client` created with `createBitsnap(...)`, or
 * configuration props (`projectId`, optional `host`, `locale`, `storage`,
 * `storageKeyPrefix`).
 */
export function BitsnapProvider(props: BitsnapProviderProps) {
  const {
    client: providedClient,
    projectId,
    host,
    locale,
    storage,
    storageKeyPrefix,
    children,
  } = props;

  const ownedClient = useMemo(() => {
    if (providedClient) {
      return null;
    }
    return createBitsnap({
      projectId: projectId!,
      host,
      locale,
      storage,
      storageKeyPrefix,
      clientTag: CLIENT_HEADER_VALUE,
    });
  }, [providedClient, projectId, host, locale, storage, storageKeyPrefix]);

  useEffect(() => {
    if (!ownedClient) {
      return;
    }
    cancelPendingDestroy(ownedClient);
    return () => {
      scheduleDestroy(ownedClient);
    };
  }, [ownedClient]);

  const activeClient = providedClient ?? ownedClient!;

  return (
    <BitsnapContext.Provider value={activeClient}>
      {children}
    </BitsnapContext.Provider>
  );
}

/**
 * Returns the nearest `<BitsnapProvider>`'s `BitsnapClient`, or lazily creates
 * a fallback client from the legacy global `setProjectID` / `setCustomHost` /
 * `setLocale` configuration when used outside a provider.
 */
export function useBitsnap(): BitsnapClient {
  const ctx = useContext(BitsnapContext);
  if (ctx != null) {
    return ctx;
  }
  return getDefaultBitsnapClient();
}
