import assert from "node:assert/strict";
import test from "node:test";
import { readSteps } from "./steps.ts";

test("workflow parse keeps old agent steps as database and accepts a file step", () => {
  const steps = readSteps([
    {
      id: "s_db",
      name: "List",
      toolKey: "",
      agentId: "agent-1",
      callName: "list",
      args: {},
      retries: 0,
    },
    {
      id: "s_file",
      name: "Read",
      toolKey: "",
      agentId: "agent-1",
      callName: "read_note",
      callKind: "files",
      args: { notePath: "a.md" },
      retries: 0,
    },
  ]);
  assert.equal("error" in steps, false);
  if ("error" in steps) return;
  assert.equal(steps[0]?.callKind, undefined);
  assert.equal(steps[0]?.agentId, "agent-1");
  assert.equal(steps[1]?.callKind, "files");
  assert.equal(steps[1]?.callName, "read_note");
});
