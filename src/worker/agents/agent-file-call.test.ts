import assert from "node:assert/strict";
import test from "node:test";
import { bindFilePayload, checkFileResult, readAgentFileCallInput, readAgentFileCallsInput } from "./agent-file-call.ts";

const inputSchema = `{
  "type": "object",
  "properties": {
    "notePath": { "type": "string" }
  },
  "required": ["notePath"]
}`;

const outputSchema = `{
  "type": "object",
  "properties": {
    "path": { "type": "string" },
    "content": { "type": "string" }
  },
  "required": ["path", "content"]
}`;

test("file-call save rejects a non-scalar binding and a literal that duplicates a param", () => {
  const overlap = readAgentFileCallInput({
    name: "read_note",
    enabled: true,
    operation: "readFile",
    inputSchema,
    outputSchema,
    literals: { path: "notes/a.md" },
    params: { path: "notePath" },
  });
  assert.deepEqual(overlap, { error: "path is both a fixed value and an input field." });

  const list = readAgentFileCallsInput({
    files: [
      {
        name: "read_note",
        enabled: true,
        operation: "readFile",
        inputSchema: `{
          "type": "object",
          "properties": { "paths": { "type": "array" } },
          "required": ["paths"]
        }`,
        outputSchema,
        literals: {},
        params: { path: "paths" },
      },
    ],
  });
  assert.equal("error" in list, true);

  const saved = readAgentFileCallInput({
    name: "read_note",
    enabled: true,
    operation: "readFile",
    inputSchema,
    outputSchema,
    literals: {},
    params: { path: "notePath" },
  });
  assert.equal("error" in saved, false);
});

test("file-call bind keeps literals and checks the result shape", () => {
  const bound = bindFilePayload(
    { inputSchema, literals: { ref: "main" }, params: { path: "notePath" } },
    { notePath: "notes/a.md" },
  );
  assert.deepEqual(bound, { args: { ref: "main", path: "notes/a.md" } });
  assert.deepEqual(checkFileResult(outputSchema, { path: "notes/a.md", content: "hi" }), { ok: true });
  assert.equal("error" in checkFileResult(outputSchema, { path: "notes/a.md" }), true);
});
