import assert from "node:assert/strict";
import test from "node:test";
import { readChoiceKeys } from "./app-selection.ts";

test("reads distinct choice keys", () => {
  assert.deepEqual(readChoiceKeys(["a", "b", "a"]), ["a", "b"]);
  assert.equal(readChoiceKeys(["", "ok"]), null);
  assert.equal(readChoiceKeys("a"), null);
});
