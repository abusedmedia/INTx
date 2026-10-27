import assert from "node:assert/strict";
import test from "node:test";
import { allowedWidgetTypes } from "./access.ts";

test("text is included for every grant, and a person in no group gets every widget", () => {
  assert.deepEqual(allowedWidgetTypes(null), ["text", "app"]);
  assert.deepEqual(allowedWidgetTypes([]), ["text"]);
  assert.deepEqual(allowedWidgetTypes(["app", "text", "missing"]), ["text", "app"]);
});
