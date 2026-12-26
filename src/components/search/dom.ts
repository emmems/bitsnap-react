import type { SearchElementFactory } from "./view";

/** `renderSearch` without React: elements as plain objects, and a patch that keeps what did not change. */
export type VNode = { tag: string; props: Record<string, unknown>; children: (VNode | string)[] };

export const vnode: SearchElementFactory<VNode> = (tag, props, ...children) => ({
  tag,
  props: props ?? {},
  children: children.filter((child): child is VNode | string => !!child),
});

const SVG = "http://www.w3.org/2000/svg";
const applied = new WeakMap<Node, VNode>();

function setProp(element: HTMLElement, name: string, value: unknown, previous: unknown) {
  if (name === "key") return;
  if (name === "value") {
    // Only when it differs: writing it moves the caret.
    const input = element as HTMLInputElement;
    if (input.value !== value) input.value = value as string;
  } else if (name.startsWith("on")) {
    // React's `onChange` is the DOM's `input`.
    const event = name === "onChange" ? "oninput" : name.toLowerCase();
    (element as unknown as Record<string, unknown>)[event] = value ?? null;
  } else if (name === "style") {
    const next = (value ?? {}) as Record<string, string>;
    // One by one, not the whole attribute: the widget places the dropdown with styles of its own.
    for (const key of new Set([...Object.keys(previous ?? {}), ...Object.keys(next)])) {
      const entry = next[key] ?? "";
      if (key.startsWith("--")) element.style.setProperty(key, entry);
      else (element.style as unknown as Record<string, string>)[key] = entry;
    }
  } else if (value === undefined || value === null) {
    element.removeAttribute(name === "className" ? "class" : name);
  } else {
    element.setAttribute(name === "className" ? "class" : name, String(value));
  }
}

/** Makes the children of `parent` match, by position, tag and `key`. */
export function patch(parent: Element, next: (VNode | string)[]): void {
  next.forEach((child, index) => {
    const old = parent.childNodes[index];
    if (typeof child === "string") {
      if (old?.nodeType === 3) {
        if (old.nodeValue !== child) old.nodeValue = child;
      } else place(document.createTextNode(child));
      return;
    }
    const before = old && applied.get(old);
    let element = old as HTMLElement;
    let previous = before?.props ?? {};
    if (!before || before.tag !== child.tag || before.props.key !== child.props.key) {
      element =
        child.tag === "svg" || parent.namespaceURI === SVG
          ? (document.createElementNS(SVG, child.tag) as unknown as HTMLElement)
          : document.createElement(child.tag);
      previous = {};
    }
    for (const name of new Set([...Object.keys(previous), ...Object.keys(child.props)])) {
      if (previous[name] !== child.props[name]) {
        setProp(element, name, child.props[name], previous[name]);
      }
    }
    applied.set(element, child);
    patch(element, child.children);
    if (element !== old) place(element);

    function place(node: Node) {
      if (old) parent.replaceChild(node, old);
      else parent.append(node);
    }
  });
  while (parent.childNodes.length > next.length) parent.lastChild!.remove();
}
