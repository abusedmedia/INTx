import assert from "node:assert/strict";
import test from "node:test";
import { MAX_SELECTION_OPTIONS } from "../selection/model.ts";
import { MAX_SELECT_OPTIONS, MIN_SELECT_OPTIONS, readSelectModel } from "./model.ts";

function options(count: number) {
  return Array.from({ length: count }, (_, index) => ({ value: `v${index}`, label: `L${index}` }));
}

test("reads a dropdown model only when there are more than 5 options", () => {
  assert.equal(readSelectModel({ multiple: false, options: options(MAX_SELECTION_OPTIONS) }), null);
  const read = readSelectModel({ multiple: true, prompt: " Which? ", options: options(MIN_SELECT_OPTIONS) });
  assert.equal(read?.options.length, MIN_SELECT_OPTIONS);
  assert.equal(read?.prompt, "Which?");
  assert.equal(read?.multiple, true);
  assert.equal(readSelectModel({ multiple: false, options: options(MAX_SELECT_OPTIONS + 1) }), null);
});
