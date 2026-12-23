/** How the shop looks when it speaks: its avatar and the typing dots. Shared by the message and the panel. */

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

export function typingDots(className: string): HTMLElement {
  const dots = document.createElement("span");
  dots.className = className;
  dots.append(...[1, 2, 3].map(() => document.createElement("i")));
  return dots;
}
