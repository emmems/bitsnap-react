import React from "react";
import { readPendingOrder } from "./pending-order";

/**
 * The wallet payment that nobody knows the end of yet. It is kept for the whole browser, so while it is open no button and
 * no way to the checkout starts another one, in this tab or in another. It is about the pending order: when that one is
 * settled, or the buyer leaves for another payment, there is nothing open any more.
 */
const KEY = "bitsnap_open_payment";

/** `until`: after that the buyer decides, and reads what may happen. `isAccepted`: the gateway took the payment. */
type Mark = { id: string; until: number; isAccepted: boolean };

/** `mine`: this tab is paying and says so itself. `busy`: another one is. The other two: it took too long to find out. */
export type OpenPayment = "mine" | "busy" | "unchecked" | "accepted";

const listeners = new Set<() => void>();
let mine: string | undefined;

function readMark(): Mark | undefined {
  try {
    const mark = JSON.parse(localStorage.getItem(KEY) ?? "null") as Mark | null;
    return mark != null && readPendingOrder()?.orderId === mark.id ? mark : undefined;
  } catch {
    return undefined;
  }
}

export function openPayment(): OpenPayment | undefined {
  const mark = readMark();
  if (mark == null) return undefined;
  if (Date.now() < mark.until) return mark.id === mine ? "mine" : "busy";
  return mark.isAccepted ? "accepted" : "unchecked";
}

/** Whether another payment has to wait. */
export const isPaymentOpen = (state = openPayment()): boolean => state === "mine" || state === "busy";

export const tellOpenPayment = () => listeners.forEach((listener) => listener());

export function holdPayment(mark: Mark): void {
  mine = mark.id;
  try {
    localStorage.setItem(KEY, JSON.stringify(mark));
  } catch {
    // Blocked storage: the button that pays still waits.
  }
  tellOpenPayment();
}

export function dropOpenPayment(id: string | undefined): void {
  if (readMark()?.id === id) localStorage.removeItem(KEY);
  tellOpenPayment();
}

function subscribe(listener: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    clearTimeout(timer);
    const left = (readMark()?.until ?? 0) - Date.now();
    if (left > 0) timer = setTimeout(changed, left + 1);
    listener();
  };
  changed();
  listeners.add(changed);
  window.addEventListener("storage", changed);
  return () => {
    clearTimeout(timer);
    listeners.delete(changed);
    window.removeEventListener("storage", changed);
  };
}

export const useOpenPayment = () => React.useSyncExternalStore(subscribe, openPayment, () => undefined);
