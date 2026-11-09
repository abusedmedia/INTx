import assert from "node:assert/strict";
import test from "node:test";
import { modelMessageContent } from "../agents/agent-documents.ts";

test("names attached documents on a user message for the model", () => {
  const content = modelMessageContent("Summarize this", [
    { id: "d1", title: "Release notes", characters: 12_000 },
  ]);
  assert.match(content, /^Summarize this/);
  assert.match(content, /document_read/);
  assert.match(content, /Release notes/);
  assert.match(content, /d1/);
});

test("a document-only message still names the attachment", () => {
  const content = modelMessageContent("", [{ id: "d1", title: "Paste", characters: 5000 }]);
  assert.match(content, /Attached documents/);
  assert.match(content, /d1/);
});

test("a message without documents stays the note", () => {
  assert.equal(modelMessageContent("Hello", []), "Hello");
});
