import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { selectConfiguredAgents } from "./agent-functions.ts";

describe("selectConfiguredAgents", () => {
  const agents = [{ id: "a" }, { id: "b" }];

  test("calls none until a choice is saved", () => {
    assert.deepEqual(selectConfiguredAgents(agents, false, [], (agent) => agent.id), []);
    assert.deepEqual(selectConfiguredAgents(agents, false, ["a"], (agent) => agent.id), []);
  });

  test("keeps only checked agents", () => {
    assert.deepEqual(selectConfiguredAgents(agents, true, ["b"], (agent) => agent.id), [{ id: "b" }]);
    assert.deepEqual(selectConfiguredAgents(agents, true, [], (agent) => agent.id), []);
  });
});
