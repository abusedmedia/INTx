import { readRequestUrl } from "../instance-settings.ts";

export const MAX_ARTIFACT_TEXT = 100_000;
export const MAX_ARTIFACT_BINARY = 200_000;
export const MAX_WRITE_FILES = 16;
export const MAX_TREE_ENTRIES = 200;
export const MAX_SEARCH_HITS = 50;
export const MAX_SEARCH_DEPTH = 12;
export const MAX_LOG = 50;
export const DEFAULT_REF = "main";
export const TOKEN_TTL_SECONDS = 300;

const REPO_NAME = /^[a-z][a-z0-9._-]{0,99}$/;
const REF_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
const FORK_SUFFIX = /^[a-z][a-z0-9-]{0,39}$/;

export function isRepoName(value: string): boolean {
  return REPO_NAME.test(value);
}

/** One repository name for a tool instance. The instance id is already unique. */
export function instanceRepoName(toolKey: string): string {
  return `a${toolKey}`;
}

export function lockRepoName(toolKey: string, prior: unknown, incoming: unknown): string {
  if (typeof prior === "string" && isRepoName(prior.trim())) return prior.trim();
  if (typeof incoming === "string" && isRepoName(incoming.trim())) return incoming.trim();
  return instanceRepoName(toolKey);
}

/** Shared repository for one agent's files. Distinct from tool repos (`a…`). */
export function agentRepoName(agentId: string): { name: string } | { error: string } {
  const slug = agentId.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");
  const name = `g${slug}`;
  if (!isRepoName(name)) return { error: "The repository name is not valid." };
  return { name };
}

/** Empty personal repository. Not a fork of the shared agent repository. */
export function personAgentRepoName(agentId: string, userId: string): { name: string } | { error: string } {
  const base = agentRepoName(agentId);
  if ("error" in base) return base;
  return personRepoName(base.name, userId);
}

export function personRepoName(base: string, userId: string): { name: string } | { error: string } {
  const id = userId.trim();
  if (!id) return { error: "This call has no person. A personal repository needs a person." };
  const slug = id.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 32);
  if (!slug) return { error: "This call has no person. A personal repository needs a person." };
  const name = `${base}-${slug}`;
  if (!isRepoName(name)) return { error: "The repository name is not valid." };
  return { name };
}

export function forkRepoName(base: string, suffix: string): { name: string } | { error: string } {
  if (!FORK_SUFFIX.test(suffix)) {
    return { error: "Name the fork with lowercase letters, numbers, and hyphens." };
  }
  const name = `${base}-${suffix}`;
  if (!isRepoName(name)) return { error: "That fork name is too long." };
  return { name };
}

/** Git Basic auth wants the secret without the expiry query. */
export function tokenSecret(token: string): string {
  const index = token.indexOf("?expires=");
  return index === -1 ? token : token.slice(0, index);
}

export function readRepoPath(value: unknown): { path: string } | { error: string } {
  if (typeof value !== "string") return { error: "Enter a path." };
  const path = value.trim().replaceAll("\\", "/");
  if (!path || path.length > 200) return { error: "Enter a path." };
  if (path.startsWith("/") || path.includes("\0")) return { error: "Use a path inside the repository." };
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    return { error: "Use a path inside the repository." };
  }
  return { path };
}

export function readOptionalPath(value: unknown): { path: string } | { error: string } {
  if (value === undefined || value === null || value === "") return { path: "" };
  return readRepoPath(value);
}

export function readRef(value: unknown, fallback = DEFAULT_REF): { ref: string } | { error: string } {
  if (value === undefined || value === null || value === "") return { ref: fallback };
  if (typeof value !== "string") return { error: "Name a branch." };
  const ref = value.trim();
  if (!REF_NAME.test(ref) || ref.includes("..") || ref.includes("//") || ref.endsWith("/") || ref.endsWith(".lock")) {
    return { error: "Name a branch." };
  }
  return { ref };
}

export function readCommitMessage(value: unknown): { message: string } | { error: string } {
  if (typeof value !== "string") return { error: "Enter a commit message." };
  const message = value.trim();
  if (!message || message.length > 200) return { error: "Enter a commit message of 200 characters or fewer." };
  if (/[\u0000-\u001f]/.test(message)) return { error: "Enter a commit message." };
  return { message };
}

export function readLimit(value: unknown, fallback: number, max: number): { limit: number } | { error: string } {
  if (value === undefined || value === null || value === "") return { limit: fallback };
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) return { error: "Enter a limit." };
  return { limit: Math.min(value, max) };
}

export function readWriteFiles(value: unknown): { files: { path: string; content: string }[] } | { error: string } {
  if (!Array.isArray(value) || value.length === 0) return { error: "Pass files as a list of path and content." };
  if (value.length > MAX_WRITE_FILES) return { error: `Write at most ${MAX_WRITE_FILES} files.` };
  const files: { path: string; content: string }[] = [];
  let total = 0;
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { error: "Pass files as a list of path and content." };
    const record = item as { path?: unknown; content?: unknown };
    const path = readRepoPath(record.path);
    if ("error" in path) return path;
    if (seen.has(path.path)) return { error: "Use each path once." };
    if (typeof record.content !== "string") return { error: "File content is text." };
    if (record.content.length > MAX_ARTIFACT_TEXT) return { error: "That file is too large." };
    total += record.content.length;
    if (total > MAX_ARTIFACT_TEXT * 2) return { error: "Those files are too large." };
    seen.add(path.path);
    files.push({ path: path.path, content: record.content });
  }
  return { files };
}

export function readGitHttpsUrl(value: string): { url: string } | { error: string } {
  const trimmed = value.trim();
  if (!trimmed) return { url: "" };
  if (!trimmed.startsWith("https://")) return { error: "Enter an https URL." };
  const read = readRequestUrl(trimmed);
  if ("error" in read) return { error: "Enter an https URL." };
  if (read.names.length > 0) return { error: "Enter an https URL." };
  return { url: read.url };
}

export function clipText(value: string, max = MAX_ARTIFACT_TEXT): { text: string; truncated: boolean } {
  if (value.length <= max) return { text: value, truncated: false };
  return { text: value.slice(0, max), truncated: true };
}

export function artifactsCode(error: unknown): string {
  if (!error || typeof error !== "object" || !("code" in error)) return "";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : "";
}

/** Drop tokens, remotes, and long stacks from a git failure. */
export function publicGitError(error: unknown, secret = ""): string {
  const code = artifactsCode(error);
  if (code === "EmptyCommitError") return "Nothing changed.";
  if (code === "NotFoundError") return "That branch is not in the repository.";
  if (code === "MergeNotSupportedError") return "These branches could not be merged.";
  const message = error instanceof Error ? error.message : "";
  const hidden = [secret, tokenSecret(secret)].filter((part) => part.length > 0);
  if (hidden.some((part) => message.includes(part)) || message.includes("art_v2") || /https?:\/\//.test(message)) {
    return "The repository call failed.";
  }
  if (code === "HttpError" || code === "PushRejectedError") return "The repository call failed.";
  if (message && message.length <= 160) return message;
  return "The repository call failed.";
}
