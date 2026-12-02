/**
 * Client-side allow-list for a category's `descriptionHtml`.
 *
 * The server already sanitises the description; this is the second line of
 * defence, kept tiny so the catalog bundle does not pull in DOMPurify. It
 * parses the HTML into an inert document (no scripts run, no images load),
 * then rebuilds a fresh tree that holds only the server's tag set with no
 * attributes, except `href` on links (https and mailto only) with a forced
 * `rel` and `target`. Everything else is unwrapped to its text, and elements
 * whose content is code or embedded documents are dropped with their content.
 *
 * Without a DOM (server rendering) it returns `""`, so the description never
 * reaches server HTML unsanitised.
 */

const ALLOWED_TAGS = new Set([
  "P",
  "BR",
  "H2",
  "H3",
  "H4",
  "STRONG",
  "B",
  "EM",
  "I",
  "U",
  "S",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "A",
]);

/** Dropped together with everything inside them. */
const DROPPED_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "TEMPLATE",
  "NOSCRIPT",
  "IFRAME",
  "FRAME",
  "FRAMESET",
  "OBJECT",
  "EMBED",
  "APPLET",
  "IMG",
  "PICTURE",
  "VIDEO",
  "AUDIO",
  "SOURCE",
  "TRACK",
  "CANVAS",
  "SVG",
  "MATH",
  "FORM",
  "INPUT",
  "BUTTON",
  "TEXTAREA",
  "SELECT",
  "OPTION",
  "TITLE",
  "HEAD",
  "META",
  "LINK",
  "BASE",
  "NOEMBED",
  "NOFRAMES",
  "XMP",
  "PLAINTEXT",
]);

const LINK_PROTOCOLS = new Set(["https:", "mailto:"]);

/** Longest description that is parsed at all. */
const MAX_HTML_LENGTH = 50_000;

/** Deepest nesting copied; deeper content is dropped. */
const MAX_DEPTH = 32;

function safeHref(value: string | null): string | null {
  if (value == null) {
    return null;
  }
  try {
    const url = new URL(value.trim());
    return LINK_PROTOCOLS.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function copyChildren(
  source: Node,
  target: Node,
  doc: Document,
  depth: number,
): void {
  if (depth > MAX_DEPTH) {
    return;
  }
  for (const child of Array.from(source.childNodes)) {
    if (child.nodeType === 3) {
      target.appendChild(doc.createTextNode(child.nodeValue ?? ""));
      continue;
    }
    if (child.nodeType !== 1) {
      // Comments, processing instructions, CDATA: dropped.
      continue;
    }
    const tag = (child as Element).tagName.toUpperCase();
    if (DROPPED_TAGS.has(tag)) {
      continue;
    }
    if (!ALLOWED_TAGS.has(tag)) {
      // Unknown wrapper (div, span, font...): keep its content only.
      copyChildren(child, target, doc, depth + 1);
      continue;
    }
    const clean = doc.createElement(tag.toLowerCase());
    if (tag === "A") {
      const href = safeHref((child as Element).getAttribute("href"));
      if (href != null) {
        clean.setAttribute("href", href);
        clean.setAttribute("rel", "noopener noreferrer");
        if (href.startsWith("https:")) {
          clean.setAttribute("target", "_blank");
        }
      }
    }
    copyChildren(child, clean, doc, depth + 1);
    target.appendChild(clean);
  }
}

/**
 * Returns the description reduced to the allow-list, or `""` when there is no
 * DOM, no input, or nothing readable is left.
 */
export function sanitizeCategoryHtml(
  html: string | null | undefined,
  doc: Document | null = typeof document === "undefined" ? null : document,
): string {
  if (typeof html !== "string" || html.trim() === "" || doc == null) {
    return "";
  }
  if (html.length > MAX_HTML_LENGTH) {
    return "";
  }
  const implementation = doc.implementation;
  if (implementation?.createHTMLDocument == null) {
    return "";
  }
  try {
    const inert = implementation.createHTMLDocument("");
    // Throws under a Trusted Types CSP; then the intro is skipped, not the list.
    inert.body.innerHTML = html;

    const output = inert.createElement("div");
    copyChildren(inert.body, output, inert, 0);
    if ((output.textContent ?? "").trim() === "") {
      return "";
    }
    return output.innerHTML;
  } catch {
    return "";
  }
}
