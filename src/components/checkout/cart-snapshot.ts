import {
  CART_SNAPSHOT_KEY,
  CART_SNAPSHOT_MAX_AGE_MS,
  CART_SNAPSHOT_MAX_BYTES,
  CART_SNAPSHOT_MAX_ENTRIES,
  CART_SNAPSHOT_VERSION,
  createCartSnapshotCache,
  isSnapshotPriceExpired,
  parseSnapshotFile,
  toLineDetails,
  type CartLineDetails,
  type CartSnapshot,
  type CartSnapshotCache,
  type CartSnapshotEntry,
  type SnapshotAnswer,
  type SnapshotStorage,
} from "@bitsnap/core/cart";
import { HOST } from "./constants";
import { getLocale, normalizeLocale } from "./locale";

export {
  CART_SNAPSHOT_KEY,
  CART_SNAPSHOT_MAX_AGE_MS,
  CART_SNAPSHOT_MAX_BYTES,
  CART_SNAPSHOT_MAX_ENTRIES,
  CART_SNAPSHOT_VERSION,
  isSnapshotPriceExpired,
  parseSnapshotFile,
  toLineDetails,
  type CartLineDetails,
  type CartSnapshot,
  type CartSnapshotEntry,
  type SnapshotAnswer,
  type SnapshotStorage,
};

export type CartSnapshotEnv = {
  /** The page's project; without one nothing is read or written. */
  projectID: string | undefined;
  /** Defaults to the current API host. */
  host?: string;
  /** Defaults to `localStorage`; `null` means "no storage" (memory only). */
  storage?: SnapshotStorage | null;
  /** Defaults to `Date.now()`. */
  now?: number;
};

type ResolvedEnv = {
  projectID: string;
  host: string;
  storage: SnapshotStorage | null;
  now: number;
};

function defaultStorage(): SnapshotStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function resolveEnv(env: CartSnapshotEnv): ResolvedEnv | undefined {
  // On the server the module state is shared by every request: the snapshot is
  // a browser-only cache, so reads and writes are no-ops there.
  if (typeof window === "undefined") {
    return undefined;
  }
  if (env.projectID == null || env.projectID.length === 0) {
    return undefined;
  }
  return {
    projectID: env.projectID,
    host: env.host ?? HOST,
    storage: env.storage === undefined ? defaultStorage() : env.storage,
    now: env.now ?? Date.now(),
  };
}

let activeNow = Date.now();
let activeEntry:
  | {
      projectID: string;
      host: string;
      storage: SnapshotStorage | null;
      cache: CartSnapshotCache;
    }
  | undefined;

function getCache(env: ResolvedEnv): CartSnapshotCache {
  activeNow = env.now;
  if (
    activeEntry != null &&
    activeEntry.projectID === env.projectID &&
    activeEntry.host === env.host &&
    activeEntry.storage === env.storage
  ) {
    return activeEntry.cache;
  }
  const cache = createCartSnapshotCache({
    projectId: env.projectID,
    host: env.host,
    storage: env.storage,
    now: () => activeNow,
  });
  activeEntry = {
    projectID: env.projectID,
    host: env.host,
    storage: env.storage,
    cache,
  };
  return cache;
}

let snapshotVersion = 0;
const listeners = new Set<() => void>();
let storageListenerAttached = false;

function notifySnapshotChanged(): void {
  snapshotVersion += 1;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // a listener must not break a cart write
    }
  }
}

function handleSnapshotStorage(event: StorageEvent): void {
  // `sessionStorage` has its own events; only `localStorage` holds the snapshot.
  const area = event.storageArea;
  if (area != null && area !== defaultStorage()) {
    return;
  }
  if (event.key === CART_SNAPSHOT_KEY || event.key === null) {
    activeEntry?.cache.reset();
    notifySnapshotChanged();
  }
}

/** For `useSyncExternalStore`: a `storage` event of another tab also notifies. */
export function subscribeToSnapshot(listener: () => void): () => void {
  listeners.add(listener);
  if (!storageListenerAttached && typeof window !== "undefined") {
    window.addEventListener("storage", handleSnapshotStorage);
    storageListenerAttached = true;
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && storageListenerAttached) {
      window.removeEventListener("storage", handleSnapshotStorage);
      storageListenerAttached = false;
    }
  };
}

/** Monotonic; grows on every snapshot write and on a `storage` event of the key. */
export function snapshotVersionSnapshot(): number {
  return snapshotVersion;
}

/** Forgets the in-memory fallback and the parse cache. Test aid. */
export function resetCartSnapshotState(): void {
  activeEntry?.cache.reset();
  activeEntry = undefined;
}

export function snapshotEntryKey(
  locale: string | undefined,
  productID: string,
): string {
  return `${normalizeLocale(locale) ?? getLocale()}|${productID}`;
}

/**
 * The entries of `locale` (`"en"` and `"en-US"` read the same ones), by
 * product id. An entry older than 30 days is left out; a future `at` reads as
 * `now`. Empty for another project or host, a wrong version or broken JSON.
 */
export function readSnapshot(
  locale: string | undefined,
  env: CartSnapshotEnv,
): CartSnapshot {
  const resolved = resolveEnv(env);
  if (resolved == null) {
    return {};
  }
  const wanted = normalizeLocale(locale) ?? getLocale();
  return getCache(resolved).read(wanted);
}

/**
 * Writes server answers into the snapshot and prunes it. The one write path.
 */
export function writeSnapshot(
  locale: string | undefined,
  answers: readonly SnapshotAnswer[],
  referencedProductIDs: Iterable<string>,
  env: CartSnapshotEnv,
): void {
  try {
    const resolved = resolveEnv(env);
    if (resolved == null) {
      return;
    }
    const wanted = normalizeLocale(locale) ?? getLocale();
    getCache(resolved).write(answers, referencedProductIDs, wanted);
    notifySnapshotChanged();
  } catch {
    // a cache must never break the cart
  }
}
