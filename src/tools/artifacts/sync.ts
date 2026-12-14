import git from "isomorphic-git";
import http from "isomorphic-git/http/web";
import { MemoryFS } from "./memory-fs.ts";
import { artifactsCode, publicGitError, tokenSecret } from "./paths.ts";

export const GIT_AUTHOR = { name: "INTx", email: "artifacts@intx.local" };
const DIR = "/repo";

export type RepoGit = {
  prepare(input: { remote: string; token: string; ref: string; empty: boolean }): Promise<void>;
  writeFiles(files: readonly { path: string; content: string }[]): Promise<void>;
  commit(message: string): Promise<string | "empty">;
  push(): Promise<"ok" | "rejected">;
  merge(ours: string, theirs: string): Promise<{ commit: string } | { conflict: string[] }>;
};

type Session = {
  fs: MemoryFS;
  remote: string;
  token: string;
  ref: string;
};

function auth(token: string): () => { username: string; password: string } {
  const password = tokenSecret(token);
  return () => ({ username: "x", password });
}

function parentDir(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

export function isomorphicGit(): RepoGit {
  const session: Session = { fs: new MemoryFS(), remote: "", token: "", ref: "main" };
  return {
    async prepare(input) {
      session.fs = new MemoryFS();
      session.remote = input.remote;
      session.token = input.token;
      session.ref = input.ref;
      if (input.empty) {
        await git.init({ fs: session.fs, dir: DIR, defaultBranch: input.ref });
        return;
      }
      await git.clone({
        fs: session.fs,
        http,
        dir: DIR,
        url: input.remote,
        ref: input.ref,
        singleBranch: true,
        depth: 1,
        onAuth: auth(input.token),
      });
    },
    async writeFiles(files) {
      for (const file of files) {
        const parent = parentDir(file.path);
        if (parent) await session.fs.promises.mkdir(`${DIR}/${parent}`, { recursive: true });
        await session.fs.promises.writeFile(`${DIR}/${file.path}`, file.content);
        await git.add({ fs: session.fs, dir: DIR, filepath: file.path });
      }
    },
    async commit(message) {
      try {
        return await git.commit({
          fs: session.fs,
          dir: DIR,
          message,
          author: GIT_AUTHOR,
          committer: GIT_AUTHOR,
        });
      } catch (error) {
        if (artifactsCode(error) === "EmptyCommitError") return "empty";
        throw error;
      }
    },
    async push() {
      try {
        const result = await git.push({
          fs: session.fs,
          http,
          dir: DIR,
          url: session.remote,
          ref: session.ref,
          remoteRef: session.ref,
          onAuth: auth(session.token),
        });
        return pushFailed(result) ? "rejected" : "ok";
      } catch (error) {
        if (artifactsCode(error) === "PushRejectedError") return "rejected";
        throw error;
      }
    },
    async merge(ours, theirs) {
      await git.fetch({
        fs: session.fs,
        http,
        dir: DIR,
        url: session.remote,
        ref: theirs,
        singleBranch: true,
        depth: 1,
        onAuth: auth(session.token),
      });
      try {
        const merged = await git.merge({
          fs: session.fs,
          dir: DIR,
          ours,
          theirs: `origin/${theirs}`,
          author: GIT_AUTHOR,
          committer: GIT_AUTHOR,
          abortOnConflict: true,
        });
        if (!merged.oid) return { conflict: [] };
        return { commit: merged.oid };
      } catch (error) {
        if (artifactsCode(error) === "MergeConflictError") {
          const data = (error as { data?: { filepaths?: unknown } }).data;
          const filepaths = Array.isArray(data?.filepaths)
            ? data.filepaths.filter((path): path is string => typeof path === "string")
            : [];
          return { conflict: filepaths };
        }
        throw error;
      }
    },
  };
}

function pushFailed(result: { ok?: boolean | readonly string[]; refs?: Record<string, { ok?: boolean }> }): boolean {
  if (Array.isArray(result.ok)) return result.ok.length === 0;
  if (result.ok === false) return true;
  return Object.values(result.refs ?? {}).some((ref) => ref?.ok === false);
}

export async function pushFiles(
  repoGit: RepoGit,
  input: {
    remote: string;
    token: string;
    ref: string;
    empty: boolean;
    message: string;
    files: readonly { path: string; content: string }[];
  },
): Promise<{ commit: string } | { error: string }> {
  let empty = input.empty;
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await repoGit.prepare({ remote: input.remote, token: input.token, ref: input.ref, empty });
      await repoGit.writeFiles(input.files);
      const commit = await repoGit.commit(input.message);
      if (commit === "empty") return { error: "Nothing changed." };
      const pushed = await repoGit.push();
      if (pushed === "ok") return { commit };
      empty = false;
    }
  } catch (error) {
    return { error: publicGitError(error, input.token) };
  }
  return { error: "Another write landed first. Try again." };
}

export async function mergeRefs(
  repoGit: RepoGit,
  input: { remote: string; token: string; source: string; target: string },
): Promise<{ status: "merged"; commit: string } | { status: "conflict"; files: string[] } | { error: string }> {
  if (input.source === input.target) return { error: "Choose a different branch to merge." };
  try {
    await repoGit.prepare({ remote: input.remote, token: input.token, ref: input.target, empty: false });
    const merged = await repoGit.merge(input.target, input.source);
    if ("conflict" in merged) {
      if (merged.conflict.length === 0) return { error: "These branches could not be merged." };
      return { status: "conflict", files: merged.conflict };
    }
    const pushed = await repoGit.push();
    if (pushed !== "ok") return { error: "Another write landed first. Try again." };
    return { status: "merged", commit: merged.commit };
  } catch (error) {
    return { error: publicGitError(error, input.token) };
  }
}
