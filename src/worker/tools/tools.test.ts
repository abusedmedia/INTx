import assert from "node:assert/strict";
import test from "node:test";
import { includeFunctionTools, selectAgentTools, toolAgentClosed } from "../../tools/select.ts";

const plugins = [
  { key: "current_datetime" },
  { key: "lookup_notes" },
];

test("an agent with no saved selection calls no tools", () => {
  const enabled = new Map<string, boolean>([["lookup_notes", false]]);
  assert.deepEqual(
    selectAgentTools(plugins, enabled, false, []).map((plugin) => plugin.key),
    [],
  );
});

test("a saved selection keeps only the checked tools that are still enabled", () => {
  const enabled = new Map<string, boolean>([["lookup_notes", true]]);
  assert.deepEqual(
    selectAgentTools(plugins, enabled, true, ["lookup_notes"]).map((plugin) => plugin.key),
    ["lookup_notes"],
  );
  assert.deepEqual(selectAgentTools(plugins, enabled, true, []), []);
});

test("a function trigger adds an enabled tool the agent has not checked", () => {
  const enabled = new Map<string, boolean>([
    ["lookup_notes", true],
    ["current_datetime", false],
  ]);
  const selected = selectAgentTools(plugins, enabled, true, []);
  assert.deepEqual(
    includeFunctionTools(selected, plugins, enabled, new Set(["lookup_notes", "current_datetime"])).map(
      (plugin) => plugin.key,
    ),
    ["lookup_notes"],
  );
  assert.deepEqual(
    includeFunctionTools([{ key: "lookup_notes" }], plugins, enabled, new Set(["lookup_notes"])).map(
      (plugin) => plugin.key,
    ),
    ["lookup_notes"],
  );
});

test("INTx Store stays off agents", () => {
  assert.equal(toolAgentClosed("intx_store"), true);
  assert.equal(toolAgentClosed("intx_agents"), false);
  assert.equal(toolAgentClosed("lookup_notes"), false);
});
