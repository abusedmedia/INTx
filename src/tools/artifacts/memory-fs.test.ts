import assert from "node:assert/strict";
import test from "node:test";
import git from "isomorphic-git";
import { MemoryFS } from "./memory-fs.ts";

test("an in-memory filesystem can commit a file without a remote", async () => {
  const fs = new MemoryFS();
  const dir = "/repo";
  await git.init({ fs, dir, defaultBranch: "main" });
  await fs.promises.mkdir(`${dir}/notes`, { recursive: true });
  await fs.promises.writeFile(`${dir}/notes/a.md`, "hello\n");
  await git.add({ fs, dir, filepath: "notes/a.md" });
  const oid = await git.commit({
    fs,
    dir,
    message: "start",
    author: { name: "INTx", email: "artifacts@intx.local" },
  });
  assert.match(oid, /^[0-9a-f]{40}$/);
  const files = await git.listFiles({ fs, dir, ref: "main" });
  assert.deepEqual(files, ["notes/a.md"]);
});
