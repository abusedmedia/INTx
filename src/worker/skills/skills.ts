export const MAX_SKILL_NAME = 60;
export const MAX_SKILL_DESCRIPTION = 400;
export const MAX_SKILL_BODY = 100_000;
export const MAX_SKILL_FILE = 100_000;
export const MAX_SKILL_FILES = 20;
export const MAX_SKILL_PATH = 120;
export const MAX_SKILL_CONTEXT = 60_000;
export const MAX_SKILLS_PER_TURN = 8;

export type SkillDraftFile = {
  name: string;
  content: string;
};

export type SkillDraft = {
  name: string;
  description: string;
  body: string;
  files: SkillDraftFile[];
  skipped: string[];
};

export type SkillContextFile = {
  name: string;
  content: string;
};

export type SkillContext = {
  name: string;
  description: string;
  body: string;
  files: SkillContextFile[];
};

const TEXT_EXTENSIONS = new Set([
  "md",
  "markdown",
  "txt",
  "text",
  "json",
  "csv",
  "tsv",
  "yml",
  "yaml",
  "xml",
  "html",
  "css",
  "js",
  "jsx",
  "ts",
  "tsx",
  "py",
  "rb",
  "go",
  "rs",
  "sql",
  "toml",
  "ini",
  "log",
  "rst",
  "adoc",
  "svg",
]);

export function isSkillName(value: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(value);
}

export function skillNameFromLabel(value: string): string | null {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SKILL_NAME)
    .replace(/-+$/g, "");
  return isSkillName(slug) ? slug : null;
}

export function normalizeSkillName(value: string): { name: string } | { error: string } {
  const name = skillNameFromLabel(value);
  if (!name) return { error: "Name the skill with letters, numbers, and hyphens." };
  return { name };
}

export function normalizeSkillDescription(value: string): { description: string } | { error: string } {
  const description = value.trim();
  if (description.length > MAX_SKILL_DESCRIPTION) {
    return { error: `Keep the description within ${MAX_SKILL_DESCRIPTION} characters.` };
  }
  return { description };
}

export function normalizeSkillBody(value: string): { body: string } | { error: string } {
  const body = value.replace(/^\uFEFF/, "");
  if (body.length > MAX_SKILL_BODY) {
    return { error: `Keep the skill within ${MAX_SKILL_BODY} characters.` };
  }
  return { body };
}

export function defaultSkillBody(name: string): string {
  return `# ${name}\n\nWrite the instructions to follow when someone uses /${name} in chat.\n`;
}

export function nextSkillName(existing: readonly string[]): string {
  const used = new Set(existing);
  for (let n = 1; n < 1000; n += 1) {
    const name = `skill-${n}`;
    if (!used.has(name)) return name;
  }
  return "skill";
}

export function availableSkillName(wanted: string, existing: readonly string[]): string {
  const used = new Set(existing);
  if (!used.has(wanted)) return wanted;
  for (let n = 2; n < 1000; n += 1) {
    const suffix = `-${n}`;
    const base = wanted.slice(0, MAX_SKILL_NAME - suffix.length).replace(/-+$/g, "");
    const name = `${base}${suffix}`;
    if (isSkillName(name) && !used.has(name)) return name;
  }
  return wanted;
}

export function normalizeSkillPath(value: string): string | null {
  const path = value.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!path || path.length > MAX_SKILL_PATH) return null;
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.includes("\0"))) return null;
  return parts.join("/");
}

export function isIgnoredSkillPath(path: string): boolean {
  return path.split("/").some((part) => part.startsWith(".") || part === "__MACOSX" || part === "node_modules");
}

export function isSkillTextPath(path: string): boolean {
  const base = path.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) {
    const name = base.toLowerCase();
    return name === "readme" || name === "license";
  }
  return TEXT_EXTENSIONS.has(base.slice(dot + 1).toLowerCase());
}

export function decodeSkillText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
  } catch {
    return null;
  }
}

export function readSkillFile(input: {
  name?: unknown;
  content?: unknown;
}): SkillDraftFile | { error: string } {
  if (typeof input.name !== "string") return { error: "Name the file." };
  const name = normalizeSkillPath(input.name);
  if (!name || isIgnoredSkillPath(name)) return { error: "Name the file with a path inside the skill." };
  if (typeof input.content !== "string") return { error: "Add a text file." };
  const content = input.content.replace(/^\uFEFF/, "");
  if (content.length < 1) return { error: "Add a text file." };
  if (content.includes("\0")) return { error: "Add a text file." };
  if (content.length > MAX_SKILL_FILE) {
    return { error: `Keep each file within ${MAX_SKILL_FILE} characters.` };
  }
  return { name, content };
}

type DraftEntry = { path: string; text: string | null };

export function draftFromFiles(rootLabel: string, entries: readonly DraftEntry[]): SkillDraft | { error: string } {
  const prepared: DraftEntry[] = [];
  for (const entry of entries) {
    const path = normalizeSkillPath(entry.path);
    if (!path || isIgnoredSkillPath(path)) continue;
    prepared.push({ path, text: entry.text });
  }
  const root = sharedRoot(prepared.map((entry) => entry.path));
  const stripped = prepared
    .map((entry) => ({
      path: root && (entry.path === root || entry.path.startsWith(`${root}/`))
        ? entry.path.slice(root.length + 1)
        : entry.path,
      text: entry.text,
    }))
    .filter((entry) => entry.path && !isIgnoredSkillPath(entry.path));

  const markdownPath = pickMarkdown(stripped.map((entry) => entry.path));
  if (typeof markdownPath !== "string") return markdownPath;
  const markdown = stripped.find((entry) => entry.path === markdownPath);
  if (!markdown || markdown.text === null) return { error: "The markdown file could not be read as text." };
  const body = normalizeSkillBody(markdown.text);
  if ("error" in body) return body;

  const fromFolder = skillNameFromLabel(rootLabel) ?? (root ? skillNameFromLabel(root) : null);
  const fromFile = skillNameFromLabel(markdownPath.split("/").pop()?.replace(/\.(md|markdown)$/i, "") ?? "");
  const name = fromFolder ?? fromFile;
  if (!name) return { error: "Name the skill with letters, numbers, and hyphens." };

  const files: SkillDraftFile[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const entry of stripped) {
    if (entry.path === markdownPath) continue;
    if (!isSkillTextPath(entry.path) || entry.text === null) {
      skipped.push(
        isSkillTextPath(entry.path) ? `${entry.path} could not be read as text.` : `${entry.path} is not a text file.`,
      );
      continue;
    }
    if (entry.text.length < 1) continue;
    if (entry.text.length > MAX_SKILL_FILE) {
      skipped.push(`${entry.path} is too large.`);
      continue;
    }
    if (seen.has(entry.path)) continue;
    if (files.length >= MAX_SKILL_FILES) {
      skipped.push(`${entry.path} was left out. A skill keeps ${MAX_SKILL_FILES} files.`);
      continue;
    }
    seen.add(entry.path);
    files.push({ name: entry.path, content: entry.text });
  }

  return { name, description: "", body: body.body, files, skipped };
}

function sharedRoot(paths: readonly string[]): string | null {
  const first = paths[0];
  if (!first) return null;
  const top = first.split("/")[0] ?? "";
  if (!top || !first.includes("/")) return null;
  if (!paths.every((path) => path === top || path.startsWith(`${top}/`))) return null;
  return top;
}

function pickMarkdown(paths: readonly string[]): string | { error: string } {
  const markdown = paths.filter((path) => /\.(md|markdown)$/i.test(path));
  if (markdown.length === 0) return { error: "Add a markdown file. That file is the skill." };
  const named = markdown.filter((path) => /(^|\/)skill\.md$/i.test(path));
  if (markdown.length > 1 && named.length === 0) {
    return { error: "Name the skill file SKILL.md when the folder has more than one markdown file." };
  }
  const pool = named.length > 0 ? named : markdown;
  return [...pool].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))[0] ?? {
    error: "Add a markdown file. That file is the skill.",
  };
}

export type SlashSkill = {
  id: string;
  name: string;
  role: "owner" | "member";
  updatedAt: string;
};

/** One skill per slash name. A skill this person owns wins. Otherwise the latest shared skill wins. */
export function slashSkills<T extends SlashSkill>(skills: readonly T[]): T[] {
  const ranked = [...skills].sort((a, b) => {
    if (a.role !== b.role) return a.role === "owner" ? -1 : 1;
    const byTime = b.updatedAt.localeCompare(a.updatedAt);
    if (byTime !== 0) return byTime;
    return a.id.localeCompare(b.id);
  });
  const chosen = new Map<string, string>();
  for (const skill of ranked) {
    if (!chosen.has(skill.name)) chosen.set(skill.name, skill.id);
  }
  return skills.filter((skill) => chosen.get(skill.name) === skill.id);
}

export function mentionedSkillNames(text: string, names: readonly string[]): string[] {
  const ordered = [...new Set(names.filter((name) => isSkillName(name)))].sort((a, b) => b.length - a.length);
  const found: string[] = [];
  let index = 0;
  while (index < text.length) {
    const atBoundary = index === 0 || /\s/.test(text[index - 1] ?? "");
    if (atBoundary && text[index] === "/") {
      const hit = ordered.find((name) => {
        const token = `/${name}`;
        if (!text.startsWith(token, index)) return false;
        const after = index + token.length;
        return after >= text.length || /\s/.test(text[after] ?? "");
      });
      if (hit) {
        if (!found.includes(hit)) found.push(hit);
        index += hit.length + 1;
        continue;
      }
    }
    index += 1;
  }
  return found;
}

export function formatSkillContext(skills: readonly SkillContext[]): string {
  if (skills.length === 0) return "";
  const text = [
    "Skills named in this conversation. Follow a skill when its /name appears in the message.",
    "",
    skills.map(formatOneSkill).join("\n\n"),
  ].join("\n");
  if (text.length <= MAX_SKILL_CONTEXT) return text;
  return `${text.slice(0, MAX_SKILL_CONTEXT)}\n\nThe rest of the skill text was left out.`;
}

function formatOneSkill(skill: SkillContext): string {
  const lines = [`Skill /${skill.name}`];
  if (skill.description.trim()) lines.push(skill.description.trim());
  lines.push("", skill.body.trim());
  if (skill.files.length > 0) {
    lines.push("", "Files:");
    for (const file of skill.files) lines.push(`### ${file.name}`, file.content);
  }
  return lines.join("\n");
}
