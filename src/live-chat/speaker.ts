/** How the shop looks when it speaks: its avatar, corners and typing dots. Shared by the loader, the message and the panel. */
import type { ChatConfig } from "./protocol";

/** How long the dots stay before the text replaces them. */
export const TYPING_MS = 1000;

export function httpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return;
  try {
    const url = new URL(raw);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch { /* A seller's URL is optional. */ }
  return undefined;
}

/**
 * The first valid `https://` address as an image, `undefined` without one. An image
 * that does not load gives its place to `fallback`, or leaves without one.
 */
export function avatarImage(urls: unknown[], className: string, fallback?: Node): HTMLImageElement | undefined {
  const src = urls.map(httpsUrl).find(Boolean);
  if (!src) return;
  const image = document.createElement("img");
  image.className = className;
  image.onerror = () => image.replaceWith(...(fallback ? [fallback] : []));
  // `src` goes last: the request starts with the other attributes already in force.
  for (const [name, value] of Object.entries({ alt: "", referrerpolicy: "no-referrer", loading: "lazy", src })) {
    image.setAttribute(name, value);
  }
  return image;
}

/**
 * Scales every corner of the chat to the radius of the shop's branding: 0 is sharp, 12 (or no
 * radius) is the chat's own look. From 18 px on nothing gets rounder, or the text would touch the corners.
 */
export function setCorners(element: HTMLElement, look: ChatConfig["look"]) {
  const radius = look?.radius;
  if (typeof radius === "number" && radius >= 0) element.style.setProperty("--corners", String(Math.min(radius, 18) / 12));
  else element.style.removeProperty("--corners");
}

export function typingDots(className: string): HTMLElement {
  const dots = document.createElement("span");
  dots.className = className;
  dots.append(...[1, 2, 3].map(() => document.createElement("i")));
  return dots;
}
