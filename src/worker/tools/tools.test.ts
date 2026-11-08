import assert from "node:assert/strict";
import test from "node:test";
import { selectAgentTools, toolAgentClosed, toolPickerClosed } from "../../tools/select.ts";

const plugins = [
  { key: "current_datetime" },
  { key: "lookup_notes" },
  { key: "intx_agents" },
  { key: "intx_store" },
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

test("private tools stay off pickers and agents", () => {
  assert.equal(toolPickerClosed("intx_store"), true);
  assert.equal(toolPickerClosed("intx_agents"), true);
  assert.equal(toolPickerClosed("lookup_notes"), false);
  assert.equal(toolAgentClosed("intx_store"), true);
  assert.equal(toolAgentClosed("intx_agents"), true);
  assert.equal(toolAgentClosed("lookup_notes"), false);
});

test("selectAgentTools skips private tools even when checked", () => {
  const enabled = new Map<string, boolean>([
    ["lookup_notes", true],
    ["intx_agents", true],
    ["intx_store", true],
  ]);
  assert.deepEqual(
    selectAgentTools(plugins, enabled, true, ["lookup_notes", "intx_agents", "intx_store"]).map(
      (plugin) => plugin.key,
    ),
    ["lookup_notes"],
  );
});
