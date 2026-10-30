import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_SELECTION_OPTIONS,
  readSelectionModel,
  selectionLabels,
  selectionValues,
  selectionValuesForText,
} from "./model.ts";

const model = {
  multiple: false,
  options: [
    { value: "one", label: "One" },
    { value: "two", label: "Two" },
  ],
};

test("reads a radio or checkbox model and trims each option", () => {
  assert.deepEqual(readSelectionModel(model), model);
  assert.deepEqual(readSelectionModel({ multiple: true, options: [{ value: "  a ", label: " A " }] }), {
    multiple: true,
    options: [{ value: "a", label: "A" }],
  });
  const five = Array.from({ length: MAX_SELECTION_OPTIONS }, (_, index) => ({ value: `v${index}`, label: `L${index}` }));
  assert.equal(readSelectionModel({ multiple: false, options: five })?.options.length, MAX_SELECTION_OPTIONS);
});

test("rejects a model that is not a unique list of options", () => {
  assert.equal(readSelectionModel(null), null);
  assert.equal(readSelectionModel({ options: [] }), null);
  assert.equal(readSelectionModel({ multiple: false, options: [{ value: "a", label: "" }] }), null);
  assert.equal(
    readSelectionModel({
      multiple: false,
      options: [
        { value: "a", label: "A" },
        { value: "a", label: "Again" },
      ],
    }),
    null,
  );
  assert.equal(
    readSelectionModel({
      multiple: true,
      options: Array.from({ length: MAX_SELECTION_OPTIONS + 1 }, (_, index) => ({
        value: `v${index}`,
        label: `L${index}`,
      })),
    }),
    null,
  );
});

test("keeps a question and turns a choice into the label the chat sends", () => {
  const read = readSelectionModel({
    multiple: false,
    prompt: "  Who can read it?  ",
    options: [
      { value: "user", label: "Only the signed-in person" },
      { value: "app", label: "Everyone who can open the app" },
    ],
  });
  assert.ok(read?.prompt === "Who can read it?");
  if (!read) return;
  assert.equal(selectionLabels(read, ["app"]), "Everyone who can open the app");
  assert.deepEqual(selectionValuesForText(read, "Everyone who can open the app"), ["app"]);
  assert.equal(readSelectionModel({ multiple: false, prompt: 1, options: [] }), null);
});

test("exposes only values on the model, and one value for a radio list", () => {
  const radio = readSelectionModel(model);
  const checks = readSelectionModel({ ...model, multiple: true });
  assert.ok(radio && checks);
  if (!radio || !checks) return;
  assert.deepEqual(selectionValues(radio, ["two", "one", "missing"]), ["two"]);
  assert.deepEqual(selectionValues(checks, ["missing", "two", "two", "one"]), ["two", "one"]);
  assert.deepEqual(selectionValues(checks, "one"), []);
});
