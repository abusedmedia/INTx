// The builder preview asks the frame to name the component under the pointer.
import { sourceForChain, sourceSlice } from "./jsx-span.ts";
import {
  INTX_PICKED,
  MAX_PICKED_PARTS,
  MAX_PICKED_TEXT,
  readPickFocus,
  readPickToggle,
  type PickedPart,
} from "./messages.ts";

export type { PickedPart } from "./messages.ts";

export type PickTarget = {
  nodeType: number;
  tagName?: string;
  id?: string;
  className?: unknown;
  textContent?: string | null;
  parentElement: PickTarget | null;
  getAttribute(name: string): string | null;
};

type Fiber = {
  type?: unknown;
  elementType?: unknown;
  return?: Fiber | null;
  child?: Fiber | null;
  stateNode?: unknown;
};

export type PickDescription = {
  parts: PickedPart[];
  hosts: PickTarget[];
};

const MAX_WALK = 40;

/** The component under a preview click, from the inside out, plus the element for each. */
export function describePick(target: PickTarget): PickDescription | null {
  if (!isElement(target)) return null;
  if (target.id === "intx-pick-box" || target.id === "intx-pick-label" || target.id === "intx-pick-shield") return null;
  const tag = elementTag(target);
  if (tag === "html" || tag === "body") return null;

  const fromFiber = describeFiber(target);
  if (fromFiber) return fromFiber;
  return describeDom(target);
}

/** The JSX of the selected part, for the next Build message. `max` trims that source so the message still fits. */
export function pickedPrompt(parts: PickedPart[], index: number, source = "", max = 0): string {
  if (parts.length === 0) return "";
  const at = clampIndex(parts.length, index);
  const part = parts[at];
  if (!part) return "";
  const names = parts.slice(at).map((item) => item.component);
  let slice = sourceSlice(source, part.src ?? "") || sourceForChain(source, names, part.text);
  const named = `Selected source: ${part.component}.`;
  if (!slice) return max <= 0 || named.length <= max ? named : "";
  if (max > 0) {
    const overhead = "Selected source:\n```tsx\n".length + "\n```".length;
    const room = max - overhead;
    if (room < 24) return named.length <= max ? named : "";
    if (slice.length > room) slice = `${slice.slice(0, room - 1)}…`;
  }
  return `Selected source:\n\`\`\`tsx\n${slice}\n\`\`\``;
}

/**
 * Drops rendered pieces that are not in the source, and remembers where each
 * remaining part sat in the frame's chain so the highlight can follow.
 */
export function focusParts(
  parts: PickedPart[],
  source: string,
): { parts: PickedPart[]; frameIndexes: number[] } {
  const identity = parts.map((_, index) => index);
  if (!source.trim() || parts.length === 0) return { parts, frameIndexes: identity };
  const kept: PickedPart[] = [];
  const frameIndexes: number[] = [];
  parts.forEach((part, index) => {
    if (!source.includes(`<${part.component}`)) return;
    kept.push(part);
    frameIndexes.push(index);
  });
  if (kept.length === 0) return { parts, frameIndexes: identity };
  const clicked = parts[0];
  const first = kept[0];
  if (clicked && first && !first.text && clicked.text) {
    kept[0] = { ...first, text: clicked.text, label: first.label || clicked.label };
  }
  return { parts: kept, frameIndexes };
}

/** Chip label: the component, and a short bit of its text when it has some. */
export function pickedLabel(part: PickedPart): string {
  const text = part.text || part.label;
  if (!text) return part.component;
  const short = text.length > 24 ? `${text.slice(0, 24)}…` : text;
  return `${part.component}: ${short}`;
}

/** Listens in the app frame. The parent posts intx.pick; a click posts intx.picked. */
export function installAppPicker(win: Window, doc: Document): void {
  let picking = false;
  let selectedHosts: (Element | null)[] = [];
  let selectedParts: PickedPart[] = [];
  let selectedIndex = 0;
  let highlighted: Element | null = null;
  let highlightedName = "";
  let hoverTarget: Element | null = null;
  let pendingMove = 0;
  let box: HTMLElement | null = null;
  let label: HTMLElement | null = null;

  function setPicking(on: boolean) {
    picking = on;
    doc.documentElement.classList.toggle("intx-picking", on);
    const shield = ensureShield();
    if (shield) {
      shield.style.setProperty("display", on ? "block" : "none", "important");
      shield.style.setProperty("pointer-events", on ? "auto" : "none", "important");
    }
    if (!on) {
      hoverTarget = null;
      hide();
      return;
    }
    restoreSelected();
  }

  function focusPick(index: number) {
    if (!picking || index < 0 || index >= selectedParts.length) return;
    selectedIndex = index;
    restoreSelected();
  }

  function restoreSelected() {
    const host = selectedHosts[selectedIndex];
    const name = selectedParts[selectedIndex]?.component ?? "";
    if (host && name) show(host, name);
    else hide();
  }

  function hide() {
    highlighted = null;
    highlightedName = "";
    if (box) box.style.setProperty("display", "none", "important");
    if (label) label.style.setProperty("display", "none", "important");
  }

  function show(host: Element, name: string) {
    const chrome = ensureChrome();
    if (!chrome) return;
    highlighted = host;
    highlightedName = name;
    const rect = host.getBoundingClientRect();
    const color = accentColor();
    paint(chrome.box, {
      display: "block",
      position: "fixed",
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${Math.max(rect.width, 0)}px`,
      height: `${Math.max(rect.height, 0)}px`,
      "box-sizing": "border-box",
      border: `2px solid ${color}`,
      "border-radius": "4px",
      background: "transparent",
      "pointer-events": "none",
      "z-index": "2147483646",
    });
    paint(chrome.label, {
      display: name ? "block" : "none",
      position: "fixed",
      left: `${Math.max(rect.left, 0)}px`,
      top: `${Math.max(rect.top - 18, 0)}px`,
      background: color,
      color: "#fff",
      font: "600 11px/1.2 system-ui, sans-serif",
      padding: "2px 6px",
      "border-radius": "4px",
      "pointer-events": "none",
      "z-index": "2147483647",
      "white-space": "nowrap",
    });
    chrome.label.textContent = name;
  }

  function ensureShield(): HTMLElement | null {
    if (!doc.body) return null;
    let shield = doc.getElementById("intx-pick-shield");
    if (!shield) {
      shield = doc.createElement("div");
      shield.id = "intx-pick-shield";
      paint(shield, {
        display: "none",
        position: "fixed",
        left: "0",
        top: "0",
        right: "0",
        bottom: "0",
        width: "100%",
        height: "100%",
        margin: "0",
        padding: "0",
        border: "0",
        background: "transparent",
        cursor: "crosshair",
        "pointer-events": "none",
        "z-index": "2147483645",
      });
      doc.body.appendChild(shield);
      shield.addEventListener(
        "wheel",
        (event) => {
          const scrolling = doc.scrollingElement;
          if (!scrolling) return;
          scrolling.scrollBy({ left: event.deltaX, top: event.deltaY });
        },
        { passive: true },
      );
    }
    return shield;
  }

  function targetUnderShield(x: number, y: number): Element | null {
    const shield = doc.getElementById("intx-pick-shield");
    if (shield) shield.style.setProperty("pointer-events", "none", "important");
    const found = doc.elementFromPoint(x, y);
    if (shield && picking) shield.style.setProperty("pointer-events", "auto", "important");
    if (!(found instanceof Element)) return null;
    if (found.id === "intx-pick-shield" || found.id === "intx-pick-box" || found.id === "intx-pick-label") return null;
    return found;
  }

  function ensureChrome(): { box: HTMLElement; label: HTMLElement } | null {
    if (!doc.body || !doc.head) return null;
    if (!doc.getElementById("intx-pick-style")) {
      const style = doc.createElement("style");
      style.id = "intx-pick-style";
      style.textContent = "html.intx-picking, html.intx-picking * { cursor: crosshair !important; }";
      doc.head.appendChild(style);
    }
    if (!box) {
      box = doc.getElementById("intx-pick-box");
      if (!box) {
        box = doc.createElement("div");
        box.id = "intx-pick-box";
        doc.body.appendChild(box);
      }
    }
    if (!label) {
      label = doc.getElementById("intx-pick-label");
      if (!label) {
        label = doc.createElement("div");
        label.id = "intx-pick-label";
        doc.body.appendChild(label);
      }
    }
    return { box, label };
  }

  function choose(target: Element) {
    const hit = describePick(target);
    if (!hit) return;
    selectedParts = hit.parts;
    selectedHosts = hit.hosts.map((host) => (host instanceof Element ? host : null));
    selectedIndex = 0;
    const host = selectedHosts[0];
    if (host) show(host, hit.parts[0]?.component ?? "");
    win.parent.postMessage({ type: INTX_PICKED, parts: hit.parts }, "*");
  }

  function pointTarget(event: Event): Element | null {
    if ("clientX" in event && "clientY" in event) {
      const mouse = event as MouseEvent;
      const under = targetUnderShield(mouse.clientX, mouse.clientY);
      if (under) return under;
    }
    return pickTarget(event);
  }

  function onMove(event: MouseEvent) {
    if (!picking) return;
    hoverTarget = pointTarget(event);
    if (pendingMove) return;
    pendingMove = win.requestAnimationFrame(() => {
      pendingMove = 0;
      if (!picking) return;
      const target = hoverTarget;
      if (!target) {
        restoreSelected();
        return;
      }
      const hit = describePick(target);
      const host = hit?.hosts[0];
      const name = hit?.parts[0]?.component ?? "";
      if (host instanceof Element && name) show(host, name);
      else restoreSelected();
    });
  }

  function onBlock(event: Event) {
    if (!picking) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "pointerdown" && isPrimary(event)) {
      const target = pointTarget(event);
      if (target) choose(target);
    }
  }

  // A sandboxed frame does not reliably report the parent as event.source.
  // The same messages are accepted by type, which is how the fit script works.
  const hostWindow = win as Window & {
    __INTX_SET_PICK__?: (on: boolean) => void;
    __INTX_FOCUS_PICK__?: (index: number) => void;
  };
  hostWindow.__INTX_SET_PICK__ = setPicking;
  hostWindow.__INTX_FOCUS_PICK__ = focusPick;
  win.addEventListener("message", (event) => {
    const toggle = readPickToggle(event.data);
    if (toggle !== null) {
      setPicking(toggle);
      return;
    }
    const focus = readPickFocus(event.data);
    if (focus === null) return;
    focusPick(focus);
  });
  win.addEventListener("scroll", () => {
    if (picking && highlighted) show(highlighted, highlightedName);
  }, true);
  win.addEventListener("resize", () => {
    if (picking && highlighted) show(highlighted, highlightedName);
  });
  doc.addEventListener("mousemove", onMove, true);
  doc.documentElement.addEventListener("mouseleave", () => {
    hoverTarget = null;
    if (picking) restoreSelected();
  });
  for (const type of ["pointerdown", "mousedown", "mouseup", "click", "auxclick", "dblclick", "contextmenu", "dragstart", "submit"]) {
    doc.addEventListener(type, onBlock, true);
  }
}

function describeFiber(target: PickTarget): PickDescription | null {
  const fiber = fiberOf(target);
  if (!fiber) return null;
  const parts: PickedPart[] = [];
  const hosts: PickTarget[] = [];
  const seen = new Set<Fiber>();
  let current: Fiber | null = fiber;
  let guard = 0;
  while (current && guard < MAX_WALK && parts.length < MAX_PICKED_PARTS) {
    guard += 1;
    if (seen.has(current)) break;
    seen.add(current);
    const name = fiberName(current);
    if (name) {
      const previous = parts[parts.length - 1];
      if (!previous || previous.component !== name) {
        const host = hostElement(current, target);
        parts.push(describeHost(name, host));
        hosts.push(host);
      }
    }
    current = current.return ?? null;
  }
  if (parts.length === 0) return null;
  return { parts, hosts };
}

function describeDom(target: PickTarget): PickDescription | null {
  const parts: PickedPart[] = [];
  const hosts: PickTarget[] = [];
  let node: PickTarget | null = target;
  let guard = 0;
  while (node && isElement(node) && guard < 12 && parts.length < MAX_PICKED_PARTS) {
    guard += 1;
    if (node.id === "root") break;
    const name = mantineName(classText(node));
    if (name) {
      const previous = parts[parts.length - 1];
      if (!previous || previous.component !== name) {
        parts.push(describeHost(name, node));
        hosts.push(node);
      }
    }
    node = node.parentElement;
  }
  if (parts.length > 0) return { parts, hosts };
  if (target.id === "root") return null;
  const tag = elementTag(target);
  if (!tag || tag === "html" || tag === "body") return null;
  return { parts: [describeHost(tag, target)], hosts: [target] };
}

function describeHost(component: string, host: PickTarget): PickedPart {
  const text = shortText(host.textContent);
  const label = readLabel(host);
  return {
    component,
    tag: elementTag(host),
    text,
    label: label && label !== text ? label : "",
    src: sourceMark(host),
  };
}

function sourceMark(host: PickTarget): string {
  const value = host.getAttribute("data-intx-src") ?? "";
  return /^\d{1,8}:\d{1,8}$/.test(value) ? value : "";
}

function fiberOf(node: PickTarget): Fiber | null {
  const record = node as unknown as Record<string, unknown>;
  const keys = new Set<string>(Object.keys(record));
  for (const key in record) {
    if (Object.prototype.hasOwnProperty.call(record, key)) keys.add(key);
  }
  for (const key of keys) {
    if (!key.startsWith("__reactFiber$")) continue;
    const fiber = asFiber(record[key]);
    if (fiber) return fiber;
  }
  return null;
}

function asFiber(value: unknown): Fiber | null {
  if (!value || typeof value !== "object") return null;
  return value as Fiber;
}

function fiberName(fiber: Fiber): string {
  return componentName(fiber.elementType) || componentName(fiber.type);
}

function componentName(type: unknown, depth = 0): string {
  if (depth > 4 || type == null || typeof type === "string") return "";
  if (typeof type === "function") return cleanName(functionName(type));
  if (typeof type !== "object") return "";
  const record = type as { displayName?: unknown; render?: unknown; type?: unknown };
  if (typeof record.displayName === "string") {
    const named = cleanName(record.displayName);
    if (named) return named;
  }
  if (typeof record.render === "function") {
    const named = cleanName(functionName(record.render));
    if (named) return named;
  }
  if ("type" in record) return componentName(record.type, depth + 1);
  return "";
}

function functionName(fn: Function): string {
  const named = (fn as { displayName?: unknown }).displayName;
  if (typeof named === "string" && named.trim()) return named;
  return fn.name;
}

function cleanName(name: string): string {
  const trimmed = name.trim();
  const segment = trimmed.includes("/") ? trimmed.slice(trimmed.lastIndexOf("/") + 1) : trimmed;
  if (!/^[A-Za-z][A-Za-z0-9_$.]*$/.test(segment)) return "";
  if (segment === "InterfaceBoundary" || segment === "render") return "";
  return segment.slice(0, 60);
}

function hostElement(fiber: Fiber, fallback: PickTarget): PickTarget {
  const seen = new Set<Fiber>();
  let current: Fiber | null | undefined = fiber;
  for (let guard = 0; guard < 20 && current && !seen.has(current); guard += 1) {
    seen.add(current);
    if (isElement(current.stateNode)) return current.stateNode;
    current = current.child;
  }
  return fallback;
}

function isElement(value: unknown): value is PickTarget {
  if (!value || typeof value !== "object") return false;
  const node = value as Partial<PickTarget>;
  return node.nodeType === 1 && typeof node.getAttribute === "function";
}

function elementTag(node: PickTarget): string {
  const tag = (node.tagName ?? "").toLowerCase();
  return /^[a-z][a-z0-9]{0,23}$/.test(tag) ? tag : "";
}

function classText(node: PickTarget): string {
  if (typeof node.className === "string" && node.className) return node.className;
  return node.getAttribute("class") ?? "";
}

function mantineName(className: string): string {
  const match = /(?:^|\s)mantine-([A-Za-z][A-Za-z0-9]*)-root(?:\s|$)/.exec(className);
  return match?.[1] ? cleanName(match[1]) : "";
}

function readLabel(node: PickTarget): string {
  for (const name of ["aria-label", "placeholder", "title", "alt"]) {
    const text = shortText(node.getAttribute(name));
    if (text) return text;
  }
  return "";
}

function shortText(value: string | null | undefined): string {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  if (!text || text.length > MAX_PICKED_TEXT) return "";
  return text;
}

function clampIndex(length: number, index: number): number {
  if (!Number.isInteger(index) || index < 0 || index >= length) return 0;
  return index;
}

function paint(el: HTMLElement, styles: Record<string, string>) {
  for (const [key, value] of Object.entries(styles)) el.style.setProperty(key, value, "important");
}

function accentColor(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue("--mantine-primary-color-filled").trim();
  return value || "#228be6";
}

function pickTarget(event: Event): Element | null {
  for (const item of event.composedPath()) {
    if (!(item instanceof Element)) continue;
    if (item.id === "intx-pick-box" || item.id === "intx-pick-label" || item.id === "intx-pick-shield") continue;
    const tag = item.tagName.toLowerCase();
    if (tag === "html" || tag === "body") continue;
    return item;
  }
  return null;
}

function isPrimary(event: Event): boolean {
  return event instanceof PointerEvent ? event.button === 0 : true;
}
