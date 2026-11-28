import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptWidgetReply,
  choiceWidgetPrompt,
  isJsonObjectText,
  readWidgetReply,
  replyPlainText,
  widgetPrompt,
} from "./registry.ts";
import { textWidgetReply } from "./text/widget.ts";

const INTERFACE_ID = "11111111-1111-4111-8111-111111111111";

test("a selection widget is stored and named in the shared widget prompt", () => {
  const json = JSON.stringify({
    type: "selection",
    content: {
      multiple: false,
      prompt: "Who?",
      options: [{ value: "user", label: "Only me" }],
    },
  });
  assert.deepEqual(JSON.parse(acceptWidgetReply(json) ?? "null"), JSON.parse(json));
  assert.equal(replyPlainText(json), "Who?\nOnly me");
  assert.deepEqual(readWidgetReply(json)?.type, "selection");
  assert.match(widgetPrompt(), /"selection"/);
  assert.match(widgetPrompt(), /"select"/);
  assert.match(widgetPrompt(), /at most 5 options/);
  assert.match(widgetPrompt(), /more than 5 options/);
  assert.ok(widgetPrompt().includes(choiceWidgetPrompt()));
  assert.doesNotMatch(choiceWidgetPrompt(), /one JSON object and nothing else/);
  assert.doesNotMatch(widgetPrompt({ choices: false }), /"selection"/);
  assert.doesNotMatch(widgetPrompt({ choices: false }), /"select"/);
});

test("a select widget is stored for the chat", () => {
  const options = Array.from({ length: 6 }, (_, index) => ({ value: `v${index}`, label: `L${index}` }));
  const json = JSON.stringify({
    type: "select",
    content: { multiple: false, prompt: "Which?", options },
  });
  assert.deepEqual(JSON.parse(acceptWidgetReply(json) ?? "null"), JSON.parse(json));
  assert.equal(readWidgetReply(json)?.type, "select");
  assert.equal(replyPlainText(json), ["Which?", ...options.map((option) => option.label)].join("\n"));
  const short = JSON.stringify({
    type: "select",
    content: { multiple: false, options: [{ value: "a", label: "A" }] },
  });
  assert.equal(readWidgetReply(short)?.type, "selection");
  const long = JSON.stringify({ type: "selection", content: { multiple: true, options } });
  assert.equal(readWidgetReply(long)?.type, "select");
});

test("a tasks widget is stored and named in the shared widget prompt", () => {
  const json = JSON.stringify({
    type: "tasks",
    content: {
      prompt: "Today",
      items: [
        { id: "milk", label: "Buy milk", checked: false },
        { id: "bank", label: "Call bank", checked: true },
      ],
    },
  });
  assert.deepEqual(JSON.parse(acceptWidgetReply(json) ?? "null"), JSON.parse(json));
  assert.equal(replyPlainText(json), "Today\n[ ] Buy milk\n[x] Call bank");
  assert.deepEqual(readWidgetReply(json)?.type, "tasks");
  assert.match(widgetPrompt(), /type "tasks"/);
  assert.match(widgetPrompt(), /Update appears/);
  assert.equal(
    acceptWidgetReply(json, undefined, undefined, new Set(["text"])),
    null,
  );
  assert.deepEqual(
    JSON.parse(acceptWidgetReply(json, undefined, undefined, new Set(["text", "tasks"])) ?? "null"),
    JSON.parse(json),
  );
});

test("the prompt requires a widget object and names the text widget", () => {
  const prompt = widgetPrompt();
  assert.match(prompt, /one JSON object and nothing else/);
  assert.match(prompt, /Use one of these types only/);
  assert.match(prompt, /Do not invent other types/);
  assert.match(prompt, /free-form JSON object/);
  assert.match(prompt, /inside content as markdown/);
  assert.match(prompt, /type "text"/);
  assert.match(prompt, /markdown/);
  assert.match(prompt, /\{"type":"text","content":"your reply"\}/);
  assert.doesNotMatch(prompt, /type "app"/);
});

test("the prompt names the app widget when a turn names one", () => {
  const prompt = widgetPrompt({ named: true });
  assert.match(prompt, /type "app"/);
  assert.doesNotMatch(prompt, /type "interface"/);
  assert.match(prompt, /type "text"/);
  assert.match(prompt, /that reply may also have "input"/);
});

test("accepts a text widget, including a markdown fence, and drops extra fields", () => {
  const fenced = acceptWidgetReply('```json\n{"content":"Hello **there**","type":"text","extra":true}\n```');
  assert.equal(fenced, '{"type":"text","content":"Hello **there**"}');
  assert.deepEqual(readWidgetReply(fenced ?? ""), { type: "text", content: "Hello **there**" });
  assert.equal(replyPlainText(fenced ?? ""), "Hello **there**");
});

test("rejects a reply that is not the text widget", () => {
  assert.equal(acceptWidgetReply("Hello"), null);
  assert.equal(acceptWidgetReply('{"type":"chart","content":"x"}'), null);
  assert.equal(acceptWidgetReply('{"type":"text","content":1}'), null);
  assert.equal(acceptWidgetReply("[]"), null);
  assert.equal(replyPlainText("Hello"), "Hello");
});

test("a widget grant leaves out types this person cannot use", () => {
  const prompt = widgetPrompt({ named: true, types: ["text"] });
  assert.match(prompt, /type "text"/);
  assert.doesNotMatch(prompt, /type "app"/);
  assert.equal(
    acceptWidgetReply(`{"type":"app","content":"${INTERFACE_ID}"}`, new Set([INTERFACE_ID]), undefined, new Set(["text"])),
    null,
  );
  assert.equal(
    acceptWidgetReply('{"type":"text","content":"Hello"}', undefined, undefined, new Set(["text"])),
    '{"type":"text","content":"Hello"}',
  );
});

test("accepts an app widget only for an allowed id", () => {
  const json = `{"type":"app","content":"${INTERFACE_ID}"}`;
  assert.equal(acceptWidgetReply(json), null);
  assert.equal(acceptWidgetReply(json, new Set([INTERFACE_ID])), json);
  assert.equal(acceptWidgetReply('{"type":"app","content":"Invoice"}'), null);
  assert.equal(acceptWidgetReply('{"type":"app","content":"welcome"}', new Set(["welcome"])), null);
  assert.deepEqual(readWidgetReply(json), { type: "app", content: INTERFACE_ID });
  assert.equal(replyPlainText(json), INTERFACE_ID);
});

test("keeps an app input that matches the model and drops one when the app has none", () => {
  const fields = new Map([
    [INTERFACE_ID, [{ name: "name", type: "string" as const, description: "Person" }]],
  ]);
  const allowed = new Set([INTERFACE_ID]);
  const sent = `{"type":"app","content":"${INTERFACE_ID}","input":{"name":"Ada"}}`;
  assert.equal(acceptWidgetReply(sent, allowed, fields), sent);
  assert.deepEqual(readWidgetReply(sent), {
    type: "app",
    content: INTERFACE_ID,
    input: { name: "Ada" },
  });
  assert.equal(
    acceptWidgetReply(`{"type":"app","content":"${INTERFACE_ID}","input":{"name":"Ada"}}`, allowed),
    `{"type":"app","content":"${INTERFACE_ID}"}`,
  );
  assert.equal(
    acceptWidgetReply(`{"type":"app","content":"${INTERFACE_ID}","input":{"name":1}}`, allowed, fields),
    null,
  );
  assert.equal(
    acceptWidgetReply(`{"input":{"extra":true,"name":"Ada"},"type":"app","content":"${INTERFACE_ID}"}`, allowed, fields),
    null,
  );
});

test("a stored interface widget is read as an app", () => {
  const legacy = `{"type":"interface","content":"${INTERFACE_ID}"}`;
  assert.equal(
    acceptWidgetReply(legacy, new Set([INTERFACE_ID])),
    `{"type":"app","content":"${INTERFACE_ID}"}`,
  );
  assert.deepEqual(readWidgetReply(legacy), { type: "app", content: INTERFACE_ID });
  assert.equal(replyPlainText(legacy), INTERFACE_ID);
});

test("an empty string is valid text content", () => {
  assert.equal(acceptWidgetReply('{"type":"text","content":""}'), '{"type":"text","content":""}');
});

test("a text widget reply stays within the length limit", () => {
  const json = textWidgetReply(`${"a".repeat(50)}"quoted"`, 40);
  assert.ok(json.length <= 40);
  const reply = readWidgetReply(json);
  assert.equal(reply?.type, "text");
  assert.equal(typeof reply?.content, "string");
});

test("tells a JSON object from prose", () => {
  assert.equal(isJsonObjectText('{\n  "city": "Paris"\n}'), true);
  assert.equal(isJsonObjectText("Hello"), false);
  assert.equal(isJsonObjectText("[]"), false);
  assert.equal(isJsonObjectText("{"), false);
});
