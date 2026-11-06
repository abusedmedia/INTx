import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptReply,
  agentCatalogLine,
  fieldsFromSchema,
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

test("the system prompt names each field", () => {
  const prompt = responseModelPrompt(weather);
  assert.match(prompt, /one JSON object and nothing else/);
  assert.match(prompt, /- city_one \(string\): First city/);
  assert.match(prompt, /- temperature_two \(number\)/);
  assert.doesNotMatch(prompt, /temperature_two \(number\):/);
  assert.equal(responseModelPrompt([]), "");
});

test("accepts only the object, in field order", () => {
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

test("a caller can see the JSON reply", () => {
  const stored = schemaText(weather);
  assert.equal(
    agentCatalogLine({ id: "agent-1", name: " Weather ", response_schema: stored }),
    "agent-1 (Weather). JSON reply: city_one (string), temperature_one (number), city_two (string), temperature_two (number), comment (string).",
  );
  assert.equal(
    agentCatalogLine({ id: "agent-1", name: "Weather", response_schema: "" }),
    'agent-1 (Weather). Reply: {"type":"text","content":"markdown"}.',
  );
  assert.match(withReplyShape("Compare two cities.", weather), /Returns a JSON object with city_one \(string\)/);
  assert.match(withReplyShape("Compare two cities.", []), /\{"type":"text","content":"\.\.\."\}/);
});
