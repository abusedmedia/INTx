import assert from "node:assert/strict";
import test from "node:test";
import { readChoiceKeys, selectChecked } from "./interface-selection.ts";

const items = [{ id: "clock" }, { id: "notes" }];

test("an interface with no saved choice includes every item", () => {
  assert.deepEqual(selectChecked(items, false, [], (item) => item.id), items);
  assert.deepEqual(selectChecked(items, false, ["clock"], (item) => item.id), items);
});

test("a choice list is a short list of ids", () => {
  assert.deepEqual(readChoiceKeys([" clock ", "clock", "notes"]), ["clock", "notes"]);
  assert.equal(readChoiceKeys("clock"), null);
  assert.equal(readChoiceKeys(["ok", 1]), null);
  assert.equal(readChoiceKeys([" "]), null);
  assert.equal(readChoiceKeys([`x${"y".repeat(80)}`]), null);
});

test("a saved choice keeps only the checked items that are still available", () => {
  assert.deepEqual(selectChecked(items, true, ["notes", "gone"], (item) => item.id), [{ id: "notes" }]);
  assert.deepEqual(selectChecked(items, true, [], (item) => item.id), []);
});
