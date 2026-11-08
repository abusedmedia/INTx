import assert from "node:assert/strict";
import test from "node:test";
import { askAboutSelection, selectionAskAnchor } from "./selection-ask.ts";

test("quotes the selection under the prompt", () => {
  assert.equal(askAboutSelection("What does this mean?", "Durable Objects"), 'What does this mean?\n\n"Durable Objects"');
});

test("keeps line breaks inside the quotation", () => {
  assert.equal(askAboutSelection("Explain this", "first line\nsecond line"), 'Explain this\n\n"first line\nsecond line"');
});

test("trims the prompt and the selection", () => {
  assert.equal(askAboutSelection("  Why?  ", "  this bit  "), 'Why?\n\n"this bit"');
});

test("returns nothing when the prompt or the selection is empty", () => {
  assert.equal(askAboutSelection("", "a reply"), "");
  assert.equal(askAboutSelection("   ", "a reply"), "");
  assert.equal(askAboutSelection("Why?", ""), "");
  assert.equal(askAboutSelection("Why?", "  \n  "), "");
});

test("places the prompt under the selection when it fits", () => {
  assert.deepEqual(
    selectionAskAnchor({ left: 40, top: 20, bottom: 36 }, { width: 800, height: 600 }),
    { left: 40, top: 42 },
  );
});

test("places the prompt above the selection when the bottom is too close", () => {
  assert.deepEqual(
    selectionAskAnchor({ left: 40, top: 560, bottom: 580 }, { width: 800, height: 600 }),
    { left: 40, top: 476 },
  );
});

test("keeps the prompt inside the frame", () => {
  assert.deepEqual(
    selectionAskAnchor({ left: -20, top: 20, bottom: 36 }, { width: 800, height: 600 }),
    { left: 8, top: 42 },
  );
  assert.deepEqual(
    selectionAskAnchor({ left: 900, top: 20, bottom: 36 }, { width: 800, height: 600 }),
    { left: 552, top: 42 },
  );
});
