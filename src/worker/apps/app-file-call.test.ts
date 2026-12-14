import assert from "node:assert/strict";
import test from "node:test";
import { readAppCall, refuseAppFileCall } from "./app-call-input.ts";

test("a public page and a missing grant cannot call a file", () => {
  assert.equal(
    refuseAppFileCall({ database: false }, ["agent-1"], ["read_note"], { agentId: "agent-1", name: "read_note" }),
    "This page cannot call a file.",
  );
  assert.equal(
    refuseAppFileCall(undefined, ["agent-1"], ["read_note"], { agentId: "agent-1", name: "other" }),
    "This app cannot call that file call.",
  );
  assert.equal(
    refuseAppFileCall(undefined, ["agent-1"], ["read_note"], { agentId: "agent-1", name: "read_note" }),
    null,
  );
  assert.deepEqual(readAppCall({ kind: "agent-files", agentId: "agent-1", name: "read_note", args: { notePath: "a.md" } }), {
    kind: "agent-files",
    agentId: "agent-1",
    name: "read_note",
    args: { notePath: "a.md" },
  });
});
