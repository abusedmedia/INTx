export type FrontmatterField = {
  key: string;
  value: string;
};

export type SkillFrontmatterView = { fields: FrontmatterField[] } | { raw: string };

const OPEN = /^---[ \t]*\r?\n/;
const KEY = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/;

/** The leading `---` block, when a closing fence is present. The source stays unchanged otherwise. */
export function splitSkillFrontmatter(source: string): { raw: string; body: string } | null {
  const text = source.replace(/^\uFEFF/, "");
  if (!OPEN.test(text)) return null;
  const lines = text.replace(OPEN, "").split(/\r?\n/);
  const end = lines.findIndex((line) => /^---[ \t]*$/.test(line));
  if (end < 0) return null;
  return { raw: lines.slice(0, end).join("\n"), body: lines.slice(end + 1).join("\n") };
}

export function skillPreview(source: string): { frontmatter: SkillFrontmatterView | null; markdown: string } {
  const split = splitSkillFrontmatter(source);
  if (!split) return { frontmatter: null, markdown: source };
  const raw = split.raw.trim();
  if (!raw) return { frontmatter: null, markdown: split.body };
  const fields = readFrontmatterFields(split.raw);
  return {
    frontmatter: fields && fields.length > 0 ? { fields } : { raw },
    markdown: split.body,
  };
}

/** Top-level `key: value` pairs, or null when the block is not that shape. */
export function readFrontmatterFields(raw: string): FrontmatterField[] | null {
  const fields: FrontmatterField[] = [];
  let current: { key: string; lines: string[] } | null = null;
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith("#")) continue;
    const key = !/^\s/.test(line) ? KEY.exec(line) : null;
    if (key) {
      if (current) fields.push(presentField(current));
      current = { key: key[1], lines: [key[2]] };
      continue;
    }
    if (line.trim() === "") {
      if (current) current.lines.push("");
      continue;
    }
    if (current && /^\s/.test(line)) {
      current.lines.push(line);
      continue;
    }
    return null;
  }
  if (current) fields.push(presentField(current));
  return fields;
}

function presentField(field: { key: string; lines: string[] }): FrontmatterField {
  return { key: field.key, value: presentValue(field.lines.join("\n").trim()) };
}

function presentValue(text: string): string {
  if (text.startsWith('"') && text.endsWith('"') && text.length >= 2 && !text.slice(1, -1).includes('"')) {
    return text.slice(1, -1);
  }
  if (text.startsWith("'") && text.endsWith("'") && text.length >= 2 && !text.slice(1, -1).includes("'")) {
    return text.slice(1, -1);
  }
  const block = /^([>|])[+-]?[ \t]*(?:\n([\s\S]*))?$/.exec(text);
  if (!block) return text;
  const content = dedent(block[2] ?? "");
  if (block[1] === "|") return content;
  return content
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\n/g, " ").replace(/[ \t]+/g, " ").trim())
    .filter((paragraph) => paragraph.length > 0)
    .join("\n\n");
}

function dedent(value: string): string {
  const lines = value.replace(/^\n/, "").replace(/\s+$/, "").split("\n");
  const indents = lines.filter((line) => line.trim()).map((line) => /^[ \t]*/.exec(line)?.[0].length ?? 0);
  const trim = indents.length > 0 ? Math.min(...indents) : 0;
  return lines
    .map((line) => (line.trim() ? line.slice(trim) : ""))
    .join("\n")
    .trim();
}
