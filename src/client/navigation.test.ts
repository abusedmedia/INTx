import assert from "node:assert/strict";
import test from "node:test";
import { clickLeavesDocument, nextDocumentUrl } from "./navigation.ts";

const plainClick = { button: 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };

test("a normal click stays in this document", () => {
  assert.equal(clickLeavesDocument(plainClick), false);
});

test("a modified click is left to the browser", () => {
  assert.equal(clickLeavesDocument({ ...plainClick, metaKey: true }), true);
  assert.equal(clickLeavesDocument({ ...plainClick, ctrlKey: true }), true);
  assert.equal(clickLeavesDocument({ ...plainClick, shiftKey: true }), true);
  assert.equal(clickLeavesDocument({ ...plainClick, altKey: true }), true);
  assert.equal(clickLeavesDocument({ ...plainClick, button: 1 }), true);
});

test("a section link is a new history entry on this origin", () => {
  assert.equal(nextDocumentUrl("http://localhost/agents?a=1", "/apps"), "/apps");
  assert.equal(nextDocumentUrl("http://localhost/apps?i=page-1", "/agents"), "/agents");
  assert.equal(nextDocumentUrl("http://localhost/agents", "/settings"), "/settings");
  assert.equal(nextDocumentUrl("http://localhost/settings", "/"), "/");
});

test("the current section does not add a history entry", () => {
  assert.equal(nextDocumentUrl("http://localhost/agents?a=1", "/agents"), null);
  assert.equal(nextDocumentUrl("http://localhost/apps?i=page-1", "/apps"), null);
});

test("another origin is left to the browser", () => {
  assert.equal(nextDocumentUrl("http://localhost/agents", "https://example.com/agents"), null);
});
