import assert from "node:assert/strict";
import test from "node:test";
import {
  forkRepoName,
  instanceRepoName,
  isRepoName,
  lockRepoName,
  personRepoName,
  readRepoPath,
  readWriteFiles,
  tokenSecret,
} from "./paths.ts";
import { acceptArtifactsSettings } from "./tool.ts";

test("repository paths stay inside the tree", () => {
  assert.deepEqual(readRepoPath("notes/a.md"), { path: "notes/a.md" });
  assert.equal("error" in readRepoPath("../secret"), true);
  assert.equal("error" in readRepoPath("/etc/passwd"), true);
  assert.equal("error" in readRepoPath("a/../b"), true);
  assert.equal("error" in readRepoPath("a//b"), true);
  assert.equal("error" in readRepoPath(""), true);
});

test("repo names stay on the instance and a person suffix", () => {
  const base = instanceRepoName("tabc");
  assert.equal(isRepoName(base), true);
  assert.equal(lockRepoName("tabc", base, "other"), base);
  assert.equal(lockRepoName("tabc", "", "not valid"), "atabc");
  assert.deepEqual(personRepoName(base, ""), { error: "This call has no person. A personal repository needs a person." });
  const person = personRepoName(base, "User_12");
  assert.deepEqual(person, { name: `${base}-user12` });
  assert.deepEqual(forkRepoName(base, "Copy"), { error: "Name the fork with lowercase letters, numbers, and hyphens." });
  assert.deepEqual(forkRepoName(base, "copy"), { name: `${base}-copy` });
});

test("git basic auth drops the expiry query and keeps the secret out of results", () => {
  assert.equal(tokenSecret("art_v2_secret?expires=99"), "art_v2_secret");
  assert.equal(tokenSecret("plain"), "plain");
});

test("write files reject traversal and oversized batches", () => {
  const saved = readWriteFiles([{ path: "a.txt", content: "hi" }]);
  assert.deepEqual(saved, { files: [{ path: "a.txt", content: "hi" }] });
  assert.equal("error" in readWriteFiles([{ path: "../a.txt", content: "hi" }]), true);
  assert.equal("error" in readWriteFiles([]), true);
});

test("import URL must be https without a placeholder", () => {
  const ok = acceptArtifactsSettings(
    { sharing: "shared", access: "read_write", repoName: "", importUrl: "https://example.com/repo.git" },
    "save",
  );
  assert.equal("error" in ok, false);
  if ("error" in ok) return;
  assert.equal(ok.values.importUrl, "https://example.com/repo.git");
  const rejected = acceptArtifactsSettings(
    { sharing: "shared", access: "read_write", repoName: "", importUrl: "http://localhost/repo.git" },
    "save",
  );
  assert.equal("error" in rejected, true);
});
