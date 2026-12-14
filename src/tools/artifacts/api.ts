import type { ToolCallContext, ToolSettingValue } from "../types.ts";
import { ARTIFACTS_REQUIRED, artifactsBinding } from "./binding.ts";
import {
  MAX_ARTIFACT_TEXT,
  MAX_LOG,
  MAX_SEARCH_DEPTH,
  MAX_SEARCH_HITS,
  MAX_TREE_ENTRIES,
  TOKEN_TTL_SECONDS,
  artifactsCode,
  clipText,
  forkRepoName,
  readCommitMessage,
  readLimit,
  readOptionalPath,
  readRef,
  readRepoPath,
  readWriteFiles,
} from "./paths.ts";
import { openInstanceRepo, readArtifactsSettings, withArtifactsRepo } from "./provision.ts";
import { isomorphicGit, mergeRefs, pushFiles, type RepoGit } from "./sync.ts";

export const READ_OPERATIONS = ["listTree", "readFile", "log"] as const;
export const WRITE_OPERATIONS = ["writeFiles", "fork", "mergeBranch", "importRemote"] as const;
export const ARTIFACT_OPERATIONS = [...READ_OPERATIONS, ...WRITE_OPERATIONS] as const;

export type ArtifactOperation = (typeof ARTIFACT_OPERATIONS)[number];

const WRITE_SET = new Set<string>(WRITE_OPERATIONS);

export function artifactOperations(readOnly: boolean): readonly ArtifactOperation[] {
  return readOnly ? READ_OPERATIONS : ARTIFACT_OPERATIONS;
}

export async function runArtifacts(
  env: object,
  args: Record<string, unknown>,
  values: Record<string, ToolSettingValue> | undefined,
  context?: ToolCallContext,
  git: RepoGit = isomorphicGit(),
): Promise<string> {
  if (!artifactsBinding(env)) throw new Error(ARTIFACTS_REQUIRED);
  const operation = typeof args.operation === "string" ? args.operation : "";
  if (!ARTIFACT_OPERATIONS.includes(operation as ArtifactOperation)) {
    throw new Error("operation is listTree, readFile, log, writeFiles, fork, mergeBranch, or importRemote.");
  }
  const settings = readArtifactsSettings(values);
  if (settings.access === "read_only" && WRITE_SET.has(operation)) {
    return JSON.stringify({ error: "This repository is read only." });
  }
  const opened = await openInstanceRepo(env, settings, context?.userId);
  if ("error" in opened) return JSON.stringify(opened);
  if (operation === "listTree") return listTree(env, opened.name, args);
  if (operation === "readFile") return readFile(env, opened.name, args);
  if (operation === "log") return logHistory(env, opened.name, args);
  if (operation === "writeFiles") return writeFiles(env, opened.name, args, git);
  if (operation === "fork") return forkRepo(env, opened.name, args);
  if (operation === "mergeBranch") return mergeBranch(env, opened.name, args, git);
  return importRemote(env, opened.name, settings.importUrl, settings.access === "read_only");
}

export async function listTree(env: object, name: string, args: Record<string, unknown>): Promise<string> {
  const ref = readRef(args.ref);
  if ("error" in ref) throw new Error(ref.error);
  const path = readOptionalPath(args.path);
  if ("error" in path) throw new Error(path.error);
  const listed = await withArtifactsRepo(env, name, async (repo) => {
    const history = await repo.log({ ref: ref.ref, limit: 1 });
    const head = history[0];
    if (!head) return { ref: ref.ref, path: path.path, entries: [] as { name: string; path: string; type: string }[] };
    const tree = await treeAt(repo, head.treeHash, path.path);
    if ("error" in tree) return tree;
    const children = await repo.readTree(tree.hash);
    const entries = (children ?? []).slice(0, MAX_TREE_ENTRIES).map((entry) => ({
      name: entry.name,
      path: path.path ? `${path.path}/${entry.name}` : entry.name,
      type: entry.type,
    }));
    return {
      ref: ref.ref,
      path: path.path,
      entries,
      ...(children && children.length > entries.length ? { truncated: true } : {}),
    };
  });
  if (listed && typeof listed === "object" && "error" in listed && !("entries" in listed)) {
    return JSON.stringify({ error: listed.error });
  }
  return JSON.stringify(listed);
}

async function treeAt(
  repo: ArtifactsRepo,
  treeHash: string,
  path: string,
): Promise<{ hash: string } | { error: string }> {
  let hash = treeHash;
  if (!path) return { hash };
  for (const part of path.split("/")) {
    const entries = await repo.readTree(hash);
    if (!entries) return { error: "That path is not a directory." };
    const next = entries.find((entry) => entry.name === part);
    if (!next) return { error: "That path is not a directory." };
    if (next.type !== "tree") return { error: "That path is not a directory." };
    hash = next.hash;
  }
  return { hash };
}

export async function readFile(env: object, name: string, args: Record<string, unknown>): Promise<string> {
  const ref = readRef(args.ref);
  if ("error" in ref) throw new Error(ref.error);
  const path = readRepoPath(args.path);
  if ("error" in path) throw new Error(path.error);
  const file = await withArtifactsRepo(env, name, async (repo) => repo.readFile({ ref: ref.ref, path: path.path }));
  if (file && typeof file === "object" && "error" in file) return JSON.stringify(file);
  if (!file) return JSON.stringify({ found: false, path: path.path, ref: ref.ref });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = file.type || "application/octet-stream";
  if (type.startsWith("text/") || type.includes("charset=") || type === "application/json") {
    const clipped = clipText(new TextDecoder().decode(bytes));
    return JSON.stringify({ path: path.path, ref: ref.ref, content: clipped.text, truncated: clipped.truncated });
  }
  if (bytes.byteLength > 200_000) return JSON.stringify({ error: "That file is too large." });
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return JSON.stringify({
    path: path.path,
    ref: ref.ref,
    encoding: "base64",
    contentType: type,
    content: btoa(binary),
  });
}

async function logHistory(env: object, name: string, args: Record<string, unknown>): Promise<string> {
  const ref = readRef(args.ref);
  if ("error" in ref) throw new Error(ref.error);
  const limit = readLimit(args.limit, 20, MAX_LOG);
  if ("error" in limit) throw new Error(limit.error);
  const history = await withArtifactsRepo(env, name, (repo) => repo.log({ ref: ref.ref, limit: limit.limit }));
  if (history && typeof history === "object" && "error" in history && !Array.isArray(history)) {
    return JSON.stringify(history);
  }
  const commits = (history as ArtifactsCommitMetadata[]).map((commit) => ({
    hash: commit.hash,
    message: clipText(commit.message, 500).text,
    authoredAt: commit.authoredAt,
  }));
  return JSON.stringify({ ref: ref.ref, commits });
}

export async function writeOneFile(
  env: object,
  name: string,
  args: Record<string, unknown>,
  git: RepoGit = isomorphicGit(),
): Promise<string> {
  const path = readRepoPath(args.path);
  if ("error" in path) throw new Error(path.error);
  if (typeof args.content !== "string") throw new Error("File content is text.");
  if (args.content.length > MAX_ARTIFACT_TEXT) throw new Error("That file is too large.");
  const message =
    args.message === undefined || args.message === null || args.message === ""
      ? { message: "Save file" }
      : readCommitMessage(args.message);
  if ("error" in message) throw new Error(message.error);
  return writeFiles(
    env,
    name,
    { ref: args.ref, message: message.message, files: [{ path: path.path, content: args.content }] },
    git,
  );
}

export async function searchPaths(env: object, name: string, args: Record<string, unknown>): Promise<string> {
  const ref = readRef(args.ref);
  if ("error" in ref) throw new Error(ref.error);
  const path = readOptionalPath(args.path);
  if ("error" in path) throw new Error(path.error);
  if (typeof args.query !== "string" || !args.query.trim()) throw new Error("Enter a search.");
  const query = args.query.trim();
  if (query.length > 200) throw new Error("Enter a shorter search.");
  const needle = query.toLowerCase();
  const found = await withArtifactsRepo(env, name, async (repo) => {
    const history = await repo.log({ ref: ref.ref, limit: 1 });
    const head = history[0];
    if (!head) return { ref: ref.ref, path: path.path, query, matches: [] as { path: string; name: string }[] };
    const root = await treeAt(repo, head.treeHash, path.path);
    if ("error" in root) return root;
    const matches: { path: string; name: string }[] = [];
    await walkSearch(repo, root.hash, path.path, needle, matches, 0);
    return { ref: ref.ref, path: path.path, query, matches };
  });
  if (found && typeof found === "object" && "error" in found && !("matches" in found)) {
    return JSON.stringify({ error: found.error });
  }
  return JSON.stringify(found);
}

async function walkSearch(
  repo: ArtifactsRepo,
  hash: string,
  prefix: string,
  needle: string,
  matches: { path: string; name: string }[],
  depth: number,
): Promise<void> {
  if (matches.length >= MAX_SEARCH_HITS || depth > MAX_SEARCH_DEPTH) return;
  const children = await repo.readTree(hash);
  const entries = (children ?? []).slice(0, MAX_TREE_ENTRIES);
  for (const entry of entries) {
    if (matches.length >= MAX_SEARCH_HITS) return;
    const full = prefix ? `${prefix}/${entry.name}` : entry.name;
    const hit = entry.name.toLowerCase().includes(needle) || full.toLowerCase().includes(needle);
    if (entry.type === "tree") {
      if (hit) matches.push({ path: full, name: entry.name });
      await walkSearch(repo, entry.hash, full, needle, matches, depth + 1);
      continue;
    }
    if (hit) matches.push({ path: full, name: entry.name });
  }
}

export async function writeFiles(
  env: object,
  name: string,
  args: Record<string, unknown>,
  git: RepoGit = isomorphicGit(),
): Promise<string> {
  const ref = readRef(args.ref);
  if ("error" in ref) throw new Error(ref.error);
  const message = readCommitMessage(args.message);
  if ("error" in message) throw new Error(message.error);
  const files = readWriteFiles(args.files);
  if ("error" in files) throw new Error(files.error);
  const written = await withArtifactsRepo(env, name, async (repo) => {
    const history = await repo.log({ ref: ref.ref, limit: 1 });
    const info = await repo.info();
    const token = await repo.createToken("write", TOKEN_TTL_SECONDS);
    try {
      const pushed = await pushFiles(git, {
        remote: info.remote,
        token: token.plaintext,
        ref: ref.ref,
        empty: history.length === 0,
        message: message.message,
        files: files.files,
      });
      if ("error" in pushed) return pushed;
      return { ref: ref.ref, commit: pushed.commit };
    } finally {
      await repo.revokeToken(token.id).catch(() => undefined);
    }
  });
  return JSON.stringify(written);
}

async function forkRepo(env: object, name: string, args: Record<string, unknown>): Promise<string> {
  if (typeof args.name !== "string") throw new Error("Name the fork with lowercase letters, numbers, and hyphens.");
  const target = forkRepoName(name, args.name.trim());
  if ("error" in target) throw new Error(target.error);
  const forked = await withArtifactsRepo(env, name, async (repo) => {
    try {
      const created = await repo.fork(target.name, { defaultBranchOnly: true, description: "INTx fork" });
      return { name: created.name };
    } catch (error) {
      if (artifactsCode(error) === "ALREADY_EXISTS") return { error: "That fork already exists." };
      return { error: "That fork could not be created." };
    }
  });
  return JSON.stringify(forked);
}

async function mergeBranch(
  env: object,
  name: string,
  args: Record<string, unknown>,
  git: RepoGit,
): Promise<string> {
  const source = readRef(args.sourceRef, "");
  if ("error" in source || !source.ref) throw new Error("Name the branch to merge.");
  const target = readRef(args.targetRef);
  if ("error" in target) throw new Error(target.error);
  const merged = await withArtifactsRepo(env, name, async (repo) => {
    const info = await repo.info();
    const token = await repo.createToken("write", TOKEN_TTL_SECONDS);
    try {
      return await mergeRefs(git, {
        remote: info.remote,
        token: token.plaintext,
        source: source.ref,
        target: target.ref,
      });
    } finally {
      await repo.revokeToken(token.id).catch(() => undefined);
    }
  });
  return JSON.stringify(merged);
}

async function importRemote(env: object, name: string, importUrl: string, readOnly: boolean): Promise<string> {
  if (!importUrl) return JSON.stringify({ error: "Set an import URL in Settings." });
  const artifacts = artifactsBinding(env);
  if (!artifacts) throw new Error(ARTIFACTS_REQUIRED);
  const ready = await withArtifactsRepo(env, name, async (repo) => {
    const history = await repo.log({ ref: "main", limit: 1 });
    return { empty: history.length === 0 };
  });
  if (ready && typeof ready === "object" && "error" in ready) return JSON.stringify(ready);
  if (!ready || !("empty" in ready) || !ready.empty) {
    return JSON.stringify({ error: "This repository already has commits." });
  }
  try {
    await artifacts.delete(name);
    await artifacts.import({
      source: { url: importUrl },
      target: { name, opts: { readOnly, description: "INTx repository" } },
    });
  } catch {
    await artifacts.create(name, { readOnly, description: "INTx repository", setDefaultBranch: "main" }).catch(() => undefined);
    return JSON.stringify({ error: "The import failed." });
  }
  return JSON.stringify({ imported: true });
}
