import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptCraftedCode,
  acceptCraftedDraft,
  craftedChatReply,
  craftedWorkerCode,
  defaultToolName,
  generateToolId,
  keyFromName,
  normalizeCraftedDescription,
  normalizeCraftedKey,
  normalizeCraftedName,
  serializeCraftedDraft,
} from "./crafted-source.ts";

test("a new tool is named from how many are already saved", () => {
  assert.equal(defaultToolName(0), "Code tool 1");
  assert.equal(defaultToolName(2), "Code tool 3");
  assert.equal("error" in normalizeCraftedName("  "), true);
  assert.equal("name" in normalizeCraftedName("Add"), true);
  const described = normalizeCraftedDescription("  Adds two numbers.  ");
  assert.equal("description" in described && described.description, "Adds two numbers.");
  assert.equal("error" in normalizeCraftedDescription("a".repeat(1001)), true);
  const keyed = normalizeCraftedKey(" add_numbers ");
  assert.equal("key" in keyed && keyed.key, "add_numbers");
  assert.equal("error" in normalizeCraftedKey("Add"), true);
  assert.equal("error" in normalizeCraftedKey("1tool"), true);
});

test("a chat reply keeps the sentences and the tool", () => {
  const turned = craftedChatReply(`Adds two numbers.
\`\`\`json
{"name":"Add","description":"Adds two numbers. Use when the person asks for a sum.","parameters":{"type":"object","properties":{"a":{"type":"number","description":"First number."}},"required":["a"]},"code":"export async function run(args) { return { sum: Number(args.a) }; }"}
\`\`\``);
  assert.equal(turned.error, null);
  assert.equal(turned.reply, "Adds two numbers.");
  assert.equal(turned.draft?.name, "Add");
  if (!turned.draft) return;
  const again = craftedChatReply(serializeCraftedDraft(turned.draft));
  assert.equal(again.draft?.code, turned.draft.code);
});

test("a chat reply without a tool keeps the error", () => {
  const turned = craftedChatReply("I need more detail before I can write that.");
  assert.equal(turned.draft, null);
  assert.equal(turned.reply, "I need more detail before I can write that.");
  assert.equal(typeof turned.error, "string");
});

test("a tool id is generated and is not the name", () => {
  const id = generateToolId(new Set());
  assert.match(id ?? "", /^t[0-9a-f]{20}$/);
  assert.notEqual(id, keyFromName("Add numbers"));
});

test("a drafted tool keeps one run function", () => {
  const draft = acceptCraftedDraft(`Here is the tool.
\`\`\`json
{
  "name": "Add",
  "description": "Adds two numbers. Use when the person asks for a sum.",
  "parameters": {
    "type": "object",
    "properties": {
      "a": { "type": "number", "description": "First number." },
      "b": { "type": "number", "description": "Second number." }
    },
    "required": ["a", "b"]
  },
  "code": "export async function run(args) { return { sum: Number(args.a) + Number(args.b) }; }"
}
\`\`\``);
  assert.equal("error" in draft, false);
  if ("error" in draft) return;
  assert.equal(draft.name, "Add");
  assert.deepEqual(draft.parameters.required, ["a", "b"]);
});

test("broken tool code is rejected without running it", () => {
  const rejected = acceptCraftedCode("export async function run( {");
  assert.equal("error" in rejected, true);
  if (!("error" in rejected)) return;
  assert.match(rejected.error, /could not be read/);
});

test("tool code cannot import, evaluate a string, or skip run", () => {
  assert.equal(
    "error" in acceptCraftedCode('import x from "x";\nexport async function run() { return {}; }'),
    true,
  );
  assert.equal("error" in acceptCraftedCode("export async function run(args) { return eval(args.code); }"), true);
  assert.equal("error" in acceptCraftedCode("export async function run() { return {}; }\nexport const extra = 1;"), true);
  const accepted = acceptCraftedCode("export async function run(args) { return { ok: true, value: args.value }; }");
  assert.equal("code" in accepted, true);
});

test("a crafted worker has no bindings and uses the outbound it is given", () => {
  const source = "export async function run() { return { ok: true }; }";
  const blocked = craftedWorkerCode(source, null);
  assert.equal(blocked.globalOutbound, null);
  const gate = { fetch() {} };
  const open = craftedWorkerCode(source, gate as Fetcher);
  assert.equal(open.globalOutbound, gate);
  assert.equal("env" in open, false);
  assert.equal(open.limits.cpuMs > 0, true);
  assert.equal(open.limits.subRequests > 0, true);
  assert.match(open.modules["index.js"] ?? "", /import \{ run \} from "\.\/tool\.js"/);
  assert.match(open.modules["tool.js"] ?? "", /export async function run/);
});
