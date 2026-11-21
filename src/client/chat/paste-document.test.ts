import assert from "node:assert/strict";
import test from "node:test";
import {
  attachDocumentDecision,
  documentTitleFromFileName,
  formatDocumentCharacters,
  isExtractableDocumentFile,
  isTextDocumentFile,
  MAX_CHAT_MESSAGE,
  MAX_DOCUMENT_CHARS,
  MAX_DOCUMENTS_PER_MESSAGE,
  pasteDocumentDecision,
  readTextDocumentFile,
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

test("attaches a file body with the file name as the title", () => {
  assert.deepEqual(attachDocumentDecision("notes.txt", "hello", 0), {
    action: "attach",
    title: "notes.txt",
    body: "hello",
  });
  assert.equal(documentTitleFromFileName("folder/long-" + "a".repeat(100) + ".txt").endsWith("…"), true);
});

test("recognizes text files by type or extension", () => {
  assert.equal(isTextDocumentFile({ name: "a.txt", type: "" }), true);
  assert.equal(isTextDocumentFile({ name: "a.md", type: "text/markdown" }), true);
  assert.equal(isTextDocumentFile({ name: "a.json", type: "application/json" }), true);
  assert.equal(isTextDocumentFile({ name: "a.pdf", type: "application/pdf" }), false);
  assert.equal(isTextDocumentFile({ name: "a.png", type: "image/png" }), false);
  assert.equal(isTextDocumentFile({ name: "a.html", type: "text/html" }), false);
  assert.equal(isExtractableDocumentFile({ name: "a.pdf", type: "application/pdf" }), true);
  assert.equal(isExtractableDocumentFile({ name: "a.html", type: "text/html" }), true);
});

test("reads a text file into an attach decision", async () => {
  const file = new File(["line one\nline two"], "brief.md", { type: "text/markdown" });
  assert.deepEqual(await readTextDocumentFile(file, 0), {
    action: "attach",
    title: "brief.md",
    body: "line one\nline two",
  });
  assert.deepEqual(await readTextDocumentFile(file, MAX_DOCUMENTS_PER_MESSAGE), {
    action: "error",
    error: `Attach at most ${MAX_DOCUMENTS_PER_MESSAGE} documents.`,
  });
});

test("formats a character count for a chip", () => {
  assert.equal(formatDocumentCharacters(40), "40 characters");
  assert.equal(formatDocumentCharacters(1500), "1.5k characters");
  assert.equal(formatDocumentCharacters(12_000), "12k characters");
});
