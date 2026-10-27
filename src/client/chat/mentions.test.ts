import assert from "node:assert/strict";
import test from "node:test";
import { findActiveMention, insertMention, mentionLists, mentionParts } from "./mentions.ts";

test("opens a mention at the start or after whitespace", () => {
  assert.deepEqual(findActiveMention("@", 1), { trigger: "@", query: "", start: 0, end: 1 });
  assert.deepEqual(findActiveMention("hi @al", 6), { trigger: "@", query: "al", start: 3, end: 6 });
  assert.deepEqual(findActiveMention("\n#rel", 5), { trigger: "#", query: "rel", start: 1, end: 5 });
  assert.deepEqual(findActiveMention("/sum", 4), { trigger: "/", query: "sum", start: 0, end: 4 });
});

test("ignores a trigger inside a word", () => {
  assert.equal(findActiveMention("me@work", 7), null);
  assert.equal(findActiveMention("hi", 2), null);
  assert.equal(findActiveMention("@alex", 0), null);
});

test("inserts the picked label and leaves it in the text", () => {
  const mention = findActiveMention("hi @al", 6);
  assert.ok(mention);
  const inserted = insertMention("hi @al", mention, "Alex Kim");
  assert.equal(inserted.value, "hi @Alex Kim ");
  assert.equal(inserted.caret, inserted.value.length);
});

test("keeps surrounding text when a mention is inserted mid-message", () => {
  const mention = findActiveMention("see #ro later", 7);
  assert.ok(mention);
  const inserted = insertMention("see #ro later", mention, "roadmap");
  assert.equal(inserted.value, "see #roadmap later");
  assert.equal(inserted.value.slice(inserted.caret), " later");
});

test("highlights a picked mention, including labels with spaces", () => {
  const parts = mentionParts("Ask @Alex Kim about #roadmap");
  assert.deepEqual(
    parts.filter((part) => part.mention).map((part) => part.text),
    ["@Alex Kim", "#roadmap"],
  );
  assert.equal(mentionParts("me@work")[0]?.mention, false);
});

test("highlights an interface from the list it is given", () => {
  const lists = mentionLists([], [{ id: "1", label: "Invoice" }]);
  const parts = mentionParts("Open @Invoice", lists);
  assert.deepEqual(
    parts.filter((part) => part.mention).map((part) => part.text),
    ["@Invoice"],
  );
  assert.equal(mentionParts("me@Invoice", lists)[0]?.mention, false);
  assert.equal(lists["@"].title, "Apps");
});
