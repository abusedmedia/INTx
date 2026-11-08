import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_TASK_ITEMS,
  readTasksModel,
  tasksChecked,
  tasksCheckedFromText,
  tasksDirty,
  tasksMessage,
  tasksPlainText,
} from "./model.ts";

const model = {
  prompt: "Today",
  items: [
    { id: "milk", label: "Buy milk", checked: false },
    { id: "bank", label: "Call bank", checked: true },
  ],
};

test("reads a task list and trims each field", () => {
  assert.deepEqual(readTasksModel(model), model);
  assert.deepEqual(
    readTasksModel({
      prompt: "  Errands  ",
      items: [{ id: "  a ", label: " A ", checked: true }],
    }),
    { prompt: "Errands", items: [{ id: "a", label: "A", checked: true }] },
  );
  const many = Array.from({ length: MAX_TASK_ITEMS }, (_, index) => ({
    id: `t${index}`,
    label: `Task ${index}`,
    checked: false,
  }));
  assert.equal(readTasksModel({ items: many })?.items.length, MAX_TASK_ITEMS);
});

test("rejects a model that is not a unique task list", () => {
  assert.equal(readTasksModel(null), null);
  assert.equal(readTasksModel({ items: [] }), null);
  assert.equal(readTasksModel({ items: [{ id: "a", label: "", checked: false }] }), null);
  assert.equal(readTasksModel({ items: [{ id: "a", label: "A" }] }), null);
  assert.equal(
    readTasksModel({
      items: [
        { id: "a", label: "A", checked: false },
        { id: "a", label: "Again", checked: true },
      ],
    }),
    null,
  );
  assert.equal(
    readTasksModel({
      items: Array.from({ length: MAX_TASK_ITEMS + 1 }, (_, index) => ({
        id: `t${index}`,
        label: `Task ${index}`,
        checked: false,
      })),
    }),
    null,
  );
});

test("turns the list into a checklist message and reads it back", () => {
  const read = readTasksModel(model);
  assert.ok(read);
  if (!read) return;
  assert.equal(tasksMessage(read, [true, false]), "[x] Buy milk\n[ ] Call bank");
  assert.deepEqual(tasksCheckedFromText(read, "[x] Buy milk\n[ ] Call bank"), [true, false]);
  assert.deepEqual(tasksCheckedFromText(read, "- [X] Buy milk\n* [ ] Call bank"), [true, false]);
  assert.deepEqual(tasksChecked(read, [true, false]), [true, false]);
  assert.deepEqual(tasksChecked(read, [true]), [false, true]);
  assert.equal(tasksDirty(read, [false, true]), false);
  assert.equal(tasksDirty(read, [true, true]), true);
  assert.equal(tasksPlainText(read), "Today\n[ ] Buy milk\n[x] Call bank");
});
