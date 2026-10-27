import assert from "node:assert/strict";
import test from "node:test";
import { formatInterfaceContext, mentionedInterfaces, type NamedInterface } from "./interface-mentions.ts";

const catalog: NamedInterface[] = [
  { id: "11111111-1111-4111-8111-111111111111", name: "Invoice" },
  { id: "22222222-2222-4222-8222-222222222222", name: "Invoice draft" },
  { id: "33333333-3333-4333-8333-333333333333", name: "Invoice" },
];

test("a message names an interface by its @ token", () => {
  assert.deepEqual(
    mentionedInterfaces("Open @Invoice draft today", catalog).map((item) => item.id),
    ["22222222-2222-4222-8222-222222222222"],
  );
  assert.deepEqual(
    mentionedInterfaces("Open @Invoice now", catalog).map((item) => item.name),
    ["Invoice", "Invoice"],
  );
  assert.deepEqual(mentionedInterfaces("mail me@Invoice", catalog), []);
  assert.deepEqual(mentionedInterfaces("@Invoice-extra", catalog), []);
});

test("formats the named interfaces as id and name", () => {
  const text = formatInterfaceContext([catalog[0]]);
  assert.match(text, /Show one when the page is the answer/);
  assert.match(text, /@Invoice id: 11111111-1111-4111-8111-111111111111/);
  assert.doesNotMatch(text, /Input:/);
});

test("names an app input model when the app has one", () => {
  const text = formatInterfaceContext([
    {
      ...catalog[0],
      inputFields: [
        { name: "name", type: "string", description: "Person name" },
        { name: "age", type: "number", description: "" },
      ],
    },
  ]);
  assert.match(text, /Input: name \(string\): Person name\. age \(number\)\./);
  assert.match(text, /set input to an object with these fields and no others/);
  assert.match(text, /Omit input to show the page without them/);
});
