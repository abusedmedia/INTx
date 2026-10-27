import assert from "node:assert/strict";
import test from "node:test";
import { selectAgentTools } from "../../tools/select.ts";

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
