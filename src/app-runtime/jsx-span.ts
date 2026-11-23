// Finds JSX elements in the saved component source so a preview click can send that source.

export type JsxSpan = {
  name: string;
  start: number;
  end: number;
  parent: number;
};

const TAG_NAME = /^[A-Za-z][A-Za-z0-9_$]*(?:\.[A-Za-z][A-Za-z0-9_$]*)*/;

/** Every JSX element, in source order. Offsets point at the original text. */
export function jsxSpans(source: string): JsxSpan[] {
  const spans: JsxSpan[] = [];
  const stack: number[] = [];
  let i = 0;
  while (i < source.length) {
    const skipped = skipLiteral(source, i);
    if (skipped > i) {
      i = skipped;
      continue;
    }
    if (source[i] === "<") {
      const next = consumeElement(source, i, spans, stack);
      if (next > i) {
        i = next;
        continue;
      }
    }
    i += 1;
  }
  return spans.filter((span) => span.name && span.end > span.start);
}

/** The element named by the click, from the selected component out through its ancestors. */
export function sourceForChain(source: string, names: string[], text = ""): string {
  if (!source || names.length === 0 || !names[0]) return "";
  const spans = jsxSpans(source);
  let matches = spans.filter((span) => chainMatches(spans, span, names));
  if (matches.length === 0) matches = spans.filter((span) => span.name === names[0]);
  const needle = text.replace(/\s+/g, " ").trim();
  if (matches.length > 1 && needle.length >= 2) {
    const withText = matches.filter((span) => source.slice(span.start, span.end).includes(needle));
    if (withText.length >= 1) matches = withText;
  }
  if (matches.length === 0) return "";
  matches.sort((a, b) => a.end - a.start - (b.end - b.start) || a.start - b.start);
  const chosen = matches[0];
  if (!chosen) return "";
  return source.slice(chosen.start, chosen.end);
}

/** The element a compile stamp pointed at. Empty when the range is not that source. */
export function sourceSlice(source: string, mark: string): string {
  const match = /^(\d{1,8}):(\d{1,8})$/.exec(mark);
  if (!match || !source) return "";
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > source.length) return "";
  const slice = source.slice(start, end);
  return slice.startsWith("<") ? slice : "";
}

/** Adds a source range to each JSX tag in a copy used only for compilation. */
export function stampJsxSource(source: string): string {
  const inserts = jsxSpans(source).map((span) => ({
    at: span.start + 1 + span.name.length,
    text: ` data-intx-src="${span.start}:${span.end}"`,
  }));
  inserts.sort((a, b) => b.at - a.at);
  let next = source;
  for (const insert of inserts) {
    next = `${next.slice(0, insert.at)}${insert.text}${next.slice(insert.at)}`;
  }
  return next;
}

function chainMatches(spans: JsxSpan[], span: JsxSpan, names: string[]): boolean {
  if (span.name !== names[0]) return false;
  let parent = span.parent;
  for (const ancestor of names.slice(1)) {
    let found = false;
    while (parent >= 0) {
      const current = spans[parent];
      if (!current) break;
      if (current.name === ancestor) {
        found = true;
        parent = current.parent;
        break;
      }
      parent = current.parent;
    }
    if (!found) return false;
  }
  return true;
}

function consumeElement(source: string, start: number, spans: JsxSpan[], stack: number[]): number {
  const open = readOpenTag(source, start);
  if (!open) return start;
  const span: JsxSpan = {
    name: open.name,
    start,
    end: open.tagEnd,
    parent: stack[stack.length - 1] ?? -1,
  };
  const index = spans.push(span) - 1;
  if (open.selfClosing) return open.tagEnd;
  stack.push(index);
  const end = scanChildren(source, open.tagEnd, spans, stack, index);
  stack.pop();
  return end;
}

function scanChildren(source: string, from: number, spans: JsxSpan[], stack: number[], index: number): number {
  const span = spans[index];
  if (!span) return from;
  let i = from;
  while (i < source.length) {
    if (source[i] === "{") {
      const next = scanExpression(source, i, spans, stack);
      i = next > i ? next : i + 1;
      continue;
    }
    if (source.startsWith("</", i)) {
      const close = readClose(source, i);
      if (!close) {
        i += 1;
        continue;
      }
      if (!close.name) {
        i = close.end;
        continue;
      }
      if (close.name === span.name) {
        span.end = close.end;
        return close.end;
      }
      span.end = i;
      return i;
    }
    if (source[i] === "<") {
      const next = consumeElement(source, i, spans, stack);
      i = next > i ? next : i + 1;
      continue;
    }
    i += 1;
  }
  return source.length;
}

function scanExpression(source: string, start: number, spans: JsxSpan[], stack: number[]): number {
  let i = start + 1;
  let depth = 1;
  while (i < source.length && depth > 0) {
    const skipped = skipLiteral(source, i);
    if (skipped > i) {
      i = skipped;
      continue;
    }
    if (source[i] === "{") {
      depth += 1;
      i += 1;
      continue;
    }
    if (source[i] === "}") {
      depth -= 1;
      i += 1;
      continue;
    }
    if (source[i] === "<") {
      const next = consumeElement(source, i, spans, stack);
      if (next > i) {
        i = next;
        continue;
      }
    }
    i += 1;
  }
  return i;
}

function readOpenTag(
  source: string,
  start: number,
): { name: string; tagEnd: number; selfClosing: boolean } | null {
  if (source[start] !== "<" || source[start + 1] === "/" || source[start + 1] === ">") return null;
  const prev = start > 0 ? source[start - 1] : "";
  if (/[A-Za-z0-9_$.]/.test(prev ?? "")) return null;
  const name = readTagName(source, start + 1);
  if (!name) return null;
  let i = start + 1 + name.length;
  const afterName = i;
  while (i < source.length && /\s/.test(source[i] ?? "")) i += 1;
  const next = source[i] ?? "";
  if (next !== ">" && next !== "/" && next !== "{" && !/[A-Za-z_$]/.test(next)) return null;
  if (name.length === 1 && name === name.toLowerCase() && i !== afterName && (next === ">" || next === "/")) return null;
  let depth = 0;
  while (i < source.length) {
    const skipped = skipLiteral(source, i);
    if (skipped > i) {
      i = skipped;
      continue;
    }
    if (source[i] === "{") {
      depth += 1;
      i += 1;
      continue;
    }
    if (source[i] === "}") {
      if (depth > 0) depth -= 1;
      i += 1;
      continue;
    }
    if (depth === 0 && source[i] === "/" && source[i + 1] === ">") return { name, tagEnd: i + 2, selfClosing: true };
    if (depth === 0 && source[i] === ">") return { name, tagEnd: i + 1, selfClosing: false };
    i += 1;
  }
  return null;
}

function readClose(source: string, start: number): { name: string; end: number } | null {
  if (source.slice(start, start + 2) !== "</") return null;
  if (source[start + 2] === ">") return { name: "", end: start + 3 };
  const name = readTagName(source, start + 2);
  if (!name) return null;
  let i = start + 2 + name.length;
  while (i < source.length && /\s/.test(source[i] ?? "")) i += 1;
  if (source[i] !== ">") return null;
  return { name, end: i + 1 };
}

function readTagName(source: string, index: number): string {
  return TAG_NAME.exec(source.slice(index))?.[0] ?? "";
}

function skipLiteral(source: string, index: number): number {
  const ch = source[index];
  if (ch === "/" && source[index + 1] === "/") {
    const next = source.indexOf("\n", index + 2);
    return next < 0 ? source.length : next;
  }
  if (ch === "/" && source[index + 1] === "*") {
    const next = source.indexOf("*/", index + 2);
    return next < 0 ? source.length : next + 2;
  }
  if (ch === "'" || ch === '"') return skipString(source, index, ch);
  if (ch === "`") return skipTemplate(source, index);
  return index;
}

function skipString(source: string, index: number, quote: string): number {
  let i = index + 1;
  while (i < source.length) {
    if (source[i] === "\\") {
      i += 2;
      continue;
    }
    if (source[i] === quote) return i + 1;
    i += 1;
  }
  return source.length;
}

function skipTemplate(source: string, index: number): number {
  let i = index + 1;
  while (i < source.length) {
    if (source[i] === "\\") {
      i += 2;
      continue;
    }
    if (source[i] === "`") return i + 1;
    if (source[i] === "$" && source[i + 1] === "{") {
      let depth = 1;
      i += 2;
      while (i < source.length && depth > 0) {
        const skipped = skipLiteral(source, i);
        if (skipped > i) {
          i = skipped;
          continue;
        }
        if (source[i] === "{") depth += 1;
        else if (source[i] === "}") depth -= 1;
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return source.length;
}
