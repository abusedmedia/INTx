import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptFreeReply,
  acceptReply,
  agentCatalogLine,
  fieldsFromSchema,
  jsonSchemaPrompt,
  readApiResponseSchemaText,
  readResponseModel,
  readResponseSchemaText,
  responseModelPrompt,
  schemaText,
  withReplyShape,
} from "../../response-model.ts";

const weather = [
  { name: "city_one", type: "string" as const, description: "First city" },
  { name: "temperature_one", type: "number" as const, description: "Temperature of the first city" },
  { name: "city_two", type: "string" as const, description: "Second city" },
  { name: "temperature_two", type: "number" as const, description: "" },
  { name: "comment", type: "string" as const, description: "One comment about both" },
];

test("reads a field list and stores it as a schema", () => {
  const read = readResponseModel([
    { name: " city_one ", type: "string", description: " First city " },
    { name: "ready", type: "boolean" },
  ]);
  assert.deepEqual(read, {
    fields: [
      { name: "city_one", type: "string", description: "First city" },
      { name: "ready", type: "boolean", description: "" },
    ],
  });
  if (!("fields" in read)) return;
  const stored = schemaText(read.fields);
  assert.deepEqual(fieldsFromSchema(stored), read.fields);
  assert.match(stored, /"additionalProperties":false/);
});

test("an empty list clears the JSON reply", () => {
  assert.deepEqual(readResponseModel([]), { fields: [] });
  assert.deepEqual(readResponseModel(null), { fields: [] });
  assert.equal(schemaText([]), "");
  assert.deepEqual(fieldsFromSchema(""), []);
  assert.deepEqual(readResponseSchemaText(""), { fields: [] });
  assert.deepEqual(readResponseSchemaText("   "), { fields: [] });
});

test("rejects a field list that software could not rely on", () => {
  assert.equal("error" in readResponseModel("city"), true);
  assert.equal("error" in readResponseModel([{ name: "city one", type: "string", description: "" }]), true);
  assert.equal(
    "error" in readResponseModel([
      { name: "city", type: "string", description: "" },
      { name: "city", type: "number", description: "" },
    ]),
    true,
  );
  assert.equal("error" in readResponseModel([{ name: "city", type: "array", description: "" }]), true);
  assert.equal(fieldsFromSchema("{").length, 0);
  assert.equal("error" in readResponseSchemaText("{"), true);
  assert.equal("error" in readResponseSchemaText('{"type":"array"}'), true);
  assert.equal("error" in readResponseSchemaText('{"type":"object","properties":{}}'), true);
});

test("reads a JSON schema text for the reply", () => {
  const read = readResponseSchemaText(`{
    "type": "object",
    "properties": {
      "city_one": { "type": "string", "description": " First city " },
      "ready": { "type": "boolean" }
    },
    "required": ["city_one", "ready"],
    "additionalProperties": false
  }`);
  assert.deepEqual(read, {
    fields: [
      { name: "city_one", type: "string", description: "First city" },
      { name: "ready", type: "boolean", description: "" },
    ],
  });
});

test("accepts a free API JSON schema object", () => {
  assert.deepEqual(readApiResponseSchemaText(""), { empty: true });
  const nested = {
    type: "object",
    properties: {
      items: { type: "array", items: { type: "object", properties: { id: { type: "string" } } } },
    },
  };
  const read = readApiResponseSchemaText(JSON.stringify(nested));
  assert.deepEqual(read, { schema: nested });
  assert.equal("error" in readApiResponseSchemaText("[]"), true);
  assert.equal("error" in readApiResponseSchemaText("{"), true);
});

test("the system prompt includes the free schema", () => {
  const prompt = responseModelPrompt(weather);
  assert.match(prompt, /one JSON value and nothing else/);
  assert.match(prompt, /Match this JSON Schema/);
  assert.match(prompt, /city_one/);
  assert.equal(responseModelPrompt([]), "");
  assert.match(jsonSchemaPrompt({ type: "array", items: { type: "string" } }), /"type":"array"/);
});

test("accepts only the object, in field order, for app input models", () => {
  const text = acceptReply(
    '```json\n{"comment":"Mild","temperature_two":11,"extra":true,"city_two":"Lyon","city_one":"Paris","temperature_one":18}\n```',
    weather,
  );
  assert.equal(text, null);
  const json = acceptReply(
    '{"comment":"Mild","temperature_two":11,"city_two":"Lyon","city_one":"Paris","temperature_one":18}',
    weather,
  );
  assert.equal(
    json,
    [
      "{",
      '  "city_one": "Paris",',
      '  "temperature_one": 18,',
      '  "city_two": "Lyon",',
      '  "temperature_two": 11,',
      '  "comment": "Mild"',
      "}",
    ].join("\n"),
  );
  assert.equal(acceptReply('{"city_one":"Paris"}', weather), null);
  assert.equal(acceptReply('{"city_one":1,"temperature_one":1,"city_two":"Lyon","temperature_two":2,"comment":"x"}', weather), null);
  assert.equal(acceptReply("The weather is mild.", weather), null);
});

test("a free JSON reply accepts any JSON value", () => {
  assert.equal(acceptFreeReply('{"a":[1,2],"b":{"c":true}}'), '{\n  "a": [\n    1,\n    2\n  ],\n  "b": {\n    "c": true\n  }\n}');
  assert.equal(acceptFreeReply("```json\n[1,2]\n```"), "[\n  1,\n  2\n]");
  assert.equal(acceptFreeReply("not json"), null);
});

test("a caller sees the widget, plain-text, or JSON reply shape", () => {
  assert.equal(
    agentCatalogLine({ id: "agent-1", name: " Weather " }),
    'agent-1 (Weather). Reply: {"type":"text","content":"markdown"}.',
  );
  assert.match(
    agentCatalogLine({
      id: "agent-1",
      name: "Weather",
      apiResponseSchema: JSON.stringify({ type: "object", properties: { ok: { type: "boolean" } } }),
    }),
    /JSON reply:/,
  );
  assert.match(
    agentCatalogLine({
      id: "agent-1",
      name: "Weather",
      dbCalls: [
        {
          name: "",
          inputSchema: '{ "type": "object", "properties": { "city": { "type": "string" } } }',
          outputSchema: '{ "type": "array", "items": { "type": "object" } }',
        },
        {
          name: "add",
          inputSchema: '{ "type": "object", "properties": { "name": { "type": "string" } } }',
          outputSchema: '{ "type": "object", "properties": { "name": { "type": "string" } } }',
        },
      ],
    }),
    /Database input:.*Database output:.*Database call add\./,
  );
  assert.match(
    agentCatalogLine({
      id: "agent-1",
      name: "Records",
      plainLanguage: false,
      dbCalls: [
        {
          name: "list",
          inputSchema: '{ "type": "object", "properties": {} }',
          outputSchema: '{ "type": "array", "items": { "type": "object" } }',
        },
      ],
    }),
    /Database only\..*Database call list\./,
  );
  assert.match(withReplyShape("Compare two cities."), /\{"type":"text","content":"\.\.\."\}/);
  assert.match(withReplyShape("Compare two cities.", "text"), /Returns plain text\./);
  assert.match(withReplyShape("Compare two cities.", "json"), /API reply schema/);
});
