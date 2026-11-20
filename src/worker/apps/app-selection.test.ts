import assert from "node:assert/strict";
import test from "node:test";
import { readAgentGrants, readChoiceKeys } from "./app-selection.ts";

test("reads distinct choice keys", () => {
  assert.deepEqual(readChoiceKeys(["a", "b", "a"]), ["a", "b"]);
  assert.equal(readChoiceKeys(["", "ok"]), null);
  assert.equal(readChoiceKeys("a"), null);
});

test("reads agent grants with nested calls", () => {
  assert.deepEqual(readAgentGrants([{ id: "a1", calls: ["list", "add"] }, { id: "a2", calls: [] }]), [
    { id: "a1", calls: ["list", "add"] },
    { id: "a2", calls: [] },
  ]);
  assert.equal(readAgentGrants([{ id: "a1", calls: ["list"] }, { id: "a1", calls: [] }]), null);
  assert.equal(readAgentGrants([{ id: "a1", calls: ["bad-name!"] }]), null);
  assert.equal(readAgentGrants([{ id: "a1" }]), null);
  assert.deepEqual(readAgentGrants([{ id: "a1", calls: [""] }]), [{ id: "a1", calls: [""] }]);
});
