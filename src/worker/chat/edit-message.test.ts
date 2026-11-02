import assert from "node:assert/strict";
import test from "node:test";
import { cutAtUserMessage, editMessageId, editedHistory } from "./edit-message.ts";

const messages = [
  { id: "u1", role: "user" },
  { id: "a1", role: "assistant" },
  { id: "u2", role: "user" },
  { id: "a2", role: "assistant" },
];

test("an edit id is a short string, and a new message has none", () => {
  assert.equal(editMessageId(undefined), null);
  assert.equal(editMessageId(""), null);
  assert.equal(editMessageId("  abc  "), "abc");
  assert.deepEqual(editMessageId(4), { error: "Choose a message to edit." });
  assert.deepEqual(editMessageId("x".repeat(201)), { error: "Choose a message to edit." });
});

test("an edit keeps the messages before the chosen user message", () => {
  const cut = cutAtUserMessage(messages, "u2");
  assert.deepEqual(cut, {
    before: [
      { id: "u1", role: "user" },
      { id: "a1", role: "assistant" },
    ],
    from: [
      { id: "u2", role: "user" },
      { id: "a2", role: "assistant" },
    ],
  });
  const kept = editedHistory(messages, undefined);
  assert.equal("error" in kept, false);
  if ("error" in kept) return;
  assert.deepEqual(
    kept.history.map((message) => message.id),
    ["u1", "a1", "u2", "a2"],
  );
  assert.deepEqual(editedHistory(messages, "u1"), {
    history: [],
    dropIds: ["u1", "a1", "u2", "a2"],
  });
});

test("an edit has to name a user message that is in the chat", () => {
  assert.deepEqual(cutAtUserMessage(messages, "a1"), { error: "Choose a message to edit." });
  assert.deepEqual(cutAtUserMessage(messages, "missing"), { error: "Choose a message to edit." });
});
