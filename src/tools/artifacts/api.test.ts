import assert from "node:assert/strict";
import test from "node:test";
import { ARTIFACTS_REQUIRED } from "./binding.ts";
import { runArtifacts } from "./api.ts";
import type { RepoGit } from "./sync.ts";

type Row = {
  files: Map<string, string>;
  commits: ArtifactsCommitMetadata[];
  remote: string;
};

function codeError(code: string): Error {
  const error = new Error(code) as Error & { code: string };
  error.code = code;
  return error;
}

function binding(repos: Map<string, Row>): Artifacts {
  return {
    async create(name) {
      if (repos.has(name)) throw codeError("ALREADY_EXISTS");
      const remote = `https://example.test/git/${name}.git`;
      repos.set(name, { files: new Map(), commits: [], remote });
      return {
        id: name,
        name,
        description: null,
        defaultBranch: "main",
        remote,
        token: "art_v2_create?expires=1",
      };
    },
    async get(name) {
      const row = repos.get(name);
      if (!row) throw codeError("NOT_FOUND");
      return {
        async info() {
          return {
            id: name,
            name,
            description: null,
            defaultBranch: "main",
            createdAt: "",
            updatedAt: "",
            lastPushAt: null,
            source: null,
            readOnly: false,
            remote: row.remote,
          };
        },
        async createToken() {
          return { id: "tok", plaintext: "art_v2_secret?expires=99", scope: "write" as const, expiresAt: "" };
        },
        async revokeToken() {
          return true;
        },
        async listTokens() {
          return { tokens: [], total: 0 };
        },
        async log() {
          return row.commits;
        },
        async readCommit() {
          return row.commits[0] ?? null;
        },
        async readTree() {
          return [...row.files.keys()].map((file) => ({
            name: file,
            mode: "100644",
            hash: "b".repeat(40),
            type: "blob" as const,
          }));
        },
        async readBlob() {
          return null;
        },
        async readFile(args: { path: string }) {
          const text = row.files.get(args.path);
          if (text === undefined) return null;
          return new Blob([text], { type: "text/plain;charset=utf-8" });
        },
        async fork(target: string) {
          if (repos.has(target)) throw codeError("ALREADY_EXISTS");
          repos.set(target, { files: new Map(row.files), commits: [...row.commits], remote: `https://example.test/git/${target}.git` });
          return {
            id: target,
            name: target,
            description: null,
            defaultBranch: "main",
            remote: `https://example.test/git/${target}.git`,
            token: "art_v2_fork?expires=1",
          };
        },
        [Symbol.dispose]() {},
      } as ArtifactsRepo;
    },
    async delete(name) {
      return repos.delete(name);
    },
    async list() {
      return {
        repos: [...repos.keys()].map((repoName) => ({
          id: repoName,
          name: repoName,
          description: null,
          defaultBranch: "main",
          createdAt: "",
          updatedAt: "",
          lastPushAt: null,
          source: null,
          readOnly: false,
        })),
        total: repos.size,
      };
    },
    async import(params) {
      const remote = `https://example.test/git/${params.target.name}.git`;
      repos.set(params.target.name, { files: new Map([["README.md", "imported"]]), commits: [], remote });
      return {
        id: params.target.name,
        name: params.target.name,
        description: null,
        defaultBranch: "main",
        remote,
        token: "art_v2_import?expires=1",
      };
    },
  } as Artifacts;
}

function commit(): ArtifactsCommitMetadata {
  return {
    hash: "a".repeat(40),
    treeHash: "tree",
    message: "start\n",
    author: { name: "A", email: "a@example.com" },
    committer: { name: "A", email: "a@example.com" },
    parents: [],
    authoredAt: 1,
    committedAt: 1,
  };
}

function gitScript(pushes: Array<"ok" | "rejected">, merge: { commit: string } | { conflict: string[] }): RepoGit & { attempts: number } {
  let index = 0;
  const state = { attempts: 0 };
  const repoGit: RepoGit & { attempts: number } = {
    get attempts() {
      return state.attempts;
    },
    async prepare() {},
    async writeFiles() {},
    async commit() {
      return "abc123";
    },
    async push() {
      state.attempts += 1;
      return pushes[index++] ?? "rejected";
    },
    async merge() {
      return merge;
    },
  };
  return repoGit;
}

const settings = { sharing: "shared", access: "read_write", repoName: "atool", importUrl: "" };

function assertNoSecret(body: string) {
  assert.equal(body.includes("art_v2"), false);
  assert.equal(body.includes("example.test"), false);
  assert.equal(body.includes("expires"), false);
  assert.equal(body.includes("plaintext"), false);
}

test("a call without the binding is refused", async () => {
  await assert.rejects(() => runArtifacts({}, { operation: "log" }, settings), new RegExp(ARTIFACTS_REQUIRED));
});

test("readFile returns text and listTree lists the root", async () => {
  const repos = new Map<string, Row>();
  const row: Row = {
    files: new Map([["notes.md", "hello"]]),
    commits: [commit()],
    remote: "https://example.test/git/atool.git",
  };
  repos.set("atool", row);
  const env = { ARTIFACTS: binding(repos) };
  const file = await runArtifacts(env, { operation: "readFile", path: "notes.md" }, settings);
  assertNoSecret(file);
  assert.equal(JSON.parse(file).content, "hello");
  const tree = JSON.parse(await runArtifacts(env, { operation: "listTree" }, settings));
  assert.equal(tree.entries[0].path, "notes.md");
  const history = JSON.parse(await runArtifacts(env, { operation: "log" }, settings));
  assert.equal(history.commits[0].hash, "a".repeat(40));
  assert.equal(history.commits[0].email, undefined);
});

test("writeFiles retries a rejected push once and does not return the token", async () => {
  const repos = new Map<string, Row>([["atool", { files: new Map(), commits: [commit()], remote: "https://example.test/git/atool.git" }]]);
  const git = gitScript(["rejected", "ok"], { commit: "abc123" });
  const body = await runArtifacts(
    { ARTIFACTS: binding(repos) },
    { operation: "writeFiles", message: "Update notes", files: [{ path: "notes.md", content: "next" }] },
    settings,
    undefined,
    git,
  );
  assertNoSecret(body);
  assert.deepEqual(JSON.parse(body), { ref: "main", commit: "abc123" });
  assert.equal(git.attempts, 2);
});

test("a second rejected push asks the caller to try again", async () => {
  const repos = new Map<string, Row>([["atool", { files: new Map(), commits: [commit()], remote: "https://example.test/git/atool.git" }]]);
  const git = gitScript(["rejected", "rejected"], { commit: "abc123" });
  const body = JSON.parse(
    await runArtifacts(
      { ARTIFACTS: binding(repos) },
      { operation: "writeFiles", message: "Update notes", files: [{ path: "notes.md", content: "next" }] },
      settings,
      undefined,
      git,
    ),
  );
  assert.equal(body.error, "Another write landed first. Try again.");
  assert.equal(git.attempts, 2);
});

test("mergeBranch returns conflict paths and does not push", async () => {
  const repos = new Map<string, Row>([["atool", { files: new Map(), commits: [commit()], remote: "https://example.test/git/atool.git" }]]);
  const git = gitScript([], { conflict: ["notes/a.md"] });
  const body = JSON.parse(
    await runArtifacts(
      { ARTIFACTS: binding(repos) },
      { operation: "mergeBranch", sourceRef: "topic", targetRef: "main" },
      settings,
      undefined,
      git,
    ),
  );
  assert.deepEqual(body, { status: "conflict", files: ["notes/a.md"] });
  assert.equal(git.attempts, 0);
});

test("read only and a personal call without a person refuse writes", async () => {
  const repos = new Map<string, Row>([["atool", { files: new Map(), commits: [], remote: "https://example.test/git/atool.git" }]]);
  const env = { ARTIFACTS: binding(repos) };
  const readOnly = JSON.parse(
    await runArtifacts(env, { operation: "writeFiles", message: "x", files: [{ path: "a.txt", content: "a" }] }, { ...settings, access: "read_only" }),
  );
  assert.equal(readOnly.error, "This repository is read only.");
  const personal = JSON.parse(await runArtifacts(env, { operation: "log" }, { ...settings, sharing: "personal" }, { userId: "" }));
  assert.equal(personal.error, "This call has no person. A personal repository needs a person.");
});

test("a path outside the repository is refused", async () => {
  const repos = new Map<string, Row>([["atool", { files: new Map(), commits: [], remote: "https://example.test/git/atool.git" }]]);
  await assert.rejects(
    () => runArtifacts({ ARTIFACTS: binding(repos) }, { operation: "readFile", path: "../secret" }, settings),
    /inside the repository/,
  );
});
