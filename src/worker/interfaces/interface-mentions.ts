import type { ResponseField } from "../../response-model.ts";

export const MAX_INTERFACES_PER_TURN = 8;

export type NamedInterface = { id: string; name: string; inputFields?: ResponseField[] };

export function mentionedInterfaces(text: string, catalog: readonly NamedInterface[]): NamedInterface[] {
  const names = [...new Set(catalog.map((item) => item.name).filter((name) => name.length > 0))].sort(
    (a, b) => b.length - a.length,
  );
  const foundNames: string[] = [];
  let index = 0;
  while (index < text.length) {
    const atBoundary = index === 0 || /\s/.test(text[index - 1] ?? "");
    if (atBoundary && text[index] === "@") {
      const hit = names.find((name) => {
        const token = `@${name}`;
        if (!text.startsWith(token, index)) return false;
        const after = index + token.length;
        return after >= text.length || /\s/.test(text[after] ?? "");
      });
      if (hit) {
        if (!foundNames.includes(hit)) foundNames.push(hit);
        index += hit.length + 1;
        continue;
      }
    }
    index += 1;
  }
  const found: NamedInterface[] = [];
  for (const name of foundNames) {
    for (const item of catalog) {
      if (item.name !== name || found.some((entry) => entry.id === item.id)) continue;
      found.push(item);
      if (found.length >= MAX_INTERFACES_PER_TURN) return found;
    }
  }
  return found;
}

export function formatInterfaceContext(interfaces: readonly NamedInterface[]): string {
  if (interfaces.length === 0) return "";
  return [
    "Apps named in this conversation. Show one when the page is the answer.",
    ...interfaces.flatMap((item) => interfaceLines(item)),
  ].join("\n");
}

function interfaceLines(item: NamedInterface): string[] {
  const lines = [`- @${item.name} id: ${item.id}`];
  const fields = item.inputFields ?? [];
  if (fields.length === 0) return lines;
  const listed = fields
    .map((field) => {
      const description = field.description.trim();
      return description ? `${field.name} (${field.type}): ${description}` : `${field.name} (${field.type})`;
    })
    .join(". ");
  lines.push(
    `  Input: ${listed}. When you show this page and have these values, set input to an object with these fields and no others. Omit input to show the page without them.`,
  );
  return lines;
}
