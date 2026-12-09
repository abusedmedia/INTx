import assert from "node:assert/strict";
import test from "node:test";
import {
  mergeToolGrants,
  normalizeGroupName,
  parseIdList,
  storedWidgetGrants,
  toolGrantError,
  widgetGrantError,
} from "./groups.ts";

test("names a group in 80 characters or fewer", () => {
  assert.deepEqual(normalizeGroupName("  Ops  "), { name: "Ops" });
  assert.deepEqual(normalizeGroupName("  "), { error: "Name the group." });
  assert.deepEqual(normalizeGroupName("x".repeat(81)), {
    error: "Name the group in 80 characters or fewer.",
  });
});

test("parses a list of ids", () => {
  assert.deepEqual(parseIdList([" a ", "a", "b"]), ["a", "b"]);
  assert.equal(parseIdList(["ok", 1]), null);
  assert.equal(parseIdList("a"), null);
});

test("keeps a tool grant that is no longer enabled", () => {
  assert.deepEqual(mergeToolGrants(["clock", "notes"], ["clock"], []), ["notes"]);
  assert.deepEqual(mergeToolGrants(["notes"], ["clock", "notes"], ["clock"]), ["clock"]);
});

test("keeps text off the stored widget grant and rejects an unknown widget", () => {
  assert.deepEqual(storedWidgetGrants(["text", "connect", "app", "tasks"]), ["app", "tasks"]);
  assert.equal(widgetGrantError(["text", "app", "tasks"], ["text", "app", "tasks"]), null);
  assert.equal(widgetGrantError(["chart"], ["text", "app", "tasks"]), "Choose widgets from this deployment.");
});

test("rejects a tool the deployment does not offer", () => {
  assert.equal(toolGrantError(["missing"], ["clock"], ["clock"]), "That tool is not on this deployment.");
  assert.equal(
    toolGrantError(["clock"], ["clock"], []),
    "Enable the tool before a group can record it.",
  );
  assert.equal(toolGrantError(["clock"], ["clock"], ["clock"]), null);
});
