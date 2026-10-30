import assert from "node:assert/strict";
import test from "node:test";
import { choiceWidgetReply, withoutChoiceWidget } from "./choice.ts";

function options(count: number) {
  return Array.from({ length: count }, (_, index) => ({ value: `v${index}`, label: `L${index}` }));
}

test("stores a long list as a select widget and a short list as a selection widget", () => {
  const select = choiceWidgetReply(
    JSON.stringify({ type: "selection", content: { multiple: false, prompt: "Which?", options: options(6) } }),
  );
  assert.equal(JSON.parse(select ?? "").type, "select");
  assert.equal(JSON.parse(select ?? "").content.options.length, 6);
  const selection = choiceWidgetReply(
    JSON.stringify({ type: "select", content: { multiple: true, options: options(5) } }),
  );
  assert.equal(JSON.parse(selection ?? "").type, "selection");
  assert.equal(JSON.parse(selection ?? "").content.options.length, 5);
  const wrapped = choiceWidgetReply(`Choose.\n${JSON.stringify({ type: "select", content: { multiple: false, options: options(6) } })}`);
  assert.equal(JSON.parse(wrapped ?? "").type, "select");
  assert.equal(withoutChoiceWidget(`Kept it. ${wrapped}`), "Kept it.");
});
