import assert from "node:assert/strict";
import test from "node:test";
import {
  formatDocumentCharacters,
  MAX_CHAT_MESSAGE,
  MAX_DOCUMENT_CHARS,
  MAX_DOCUMENTS_PER_MESSAGE,
  pasteDocumentDecision,
} from "./paste-document.ts";

test("inserts a paste that still fits in the message", () => {
  assert.deepEqual(pasteDocumentDecision("Hi ", "there", 0), { action: "insert" });
  assert.deepEqual(pasteDocumentDecision("", "a".repeat(MAX_CHAT_MESSAGE), 0), { action: "insert" });
});

test("attaches a paste that would push the draft past the message limit", () => {
  const body = "a".repeat(MAX_CHAT_MESSAGE);
  assert.deepEqual(pasteDocumentDecision("note", body, 0), {
    action: "attach",
    title: "a".repeat(79) + "…",
    body,
  });
});

test("refuses a sixth document or an oversized paste", () => {
  const body = "a".repeat(MAX_CHAT_MESSAGE + 1);
  assert.deepEqual(pasteDocumentDecision("", body, MAX_DOCUMENTS_PER_MESSAGE), {
    action: "error",
    error: `Attach at most ${MAX_DOCUMENTS_PER_MESSAGE} documents.`,
  });
  assert.deepEqual(pasteDocumentDecision("", "x".repeat(MAX_DOCUMENT_CHARS + 1), 0), {
    action: "error",
    error: `Keep each document within ${MAX_DOCUMENT_CHARS} characters.`,
  });
});

test("formats a character count for a chip", () => {
  assert.equal(formatDocumentCharacters(40), "40 characters");
  assert.equal(formatDocumentCharacters(1500), "1.5k characters");
  assert.equal(formatDocumentCharacters(12_000), "12k characters");
});
