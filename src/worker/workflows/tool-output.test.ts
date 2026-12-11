import assert from "node:assert/strict";
import test from "node:test";
import { packStepOutput, parseToolOutput, toolResultError } from "./tool-output.ts";

test("a workflow step keeps a tool result past 100,000 characters", () => {
  const rows = Array.from({ length: 4000 }, (_, index) => [`row-${index}`, "x".repeat(40)]);
  const text = JSON.stringify({ rows });
  assert.ok(text.length > 100_000);
  const output = parseToolOutput(text) as { rows: string[][] };
  assert.equal(output.rows.length, 4000);
  assert.equal(output.rows[3999]?.[0], "row-3999");
});

test("a tool result that is not JSON is kept whole", () => {
  const text = "x".repeat(100_001);
  assert.equal(parseToolOutput(text), text);
});

test("a tool error object fails a workflow step", () => {
  assert.equal(toolResultError({ error: "Google did not find that spreadsheet." }), "Google did not find that spreadsheet.");
  assert.equal(toolResultError({ rows: [] }), null);
  assert.equal(toolResultError({ error: "" }), null);
  assert.equal(toolResultError(null), null);
});

test("a step return keeps a small output and marks a large one stored", () => {
  const small = packStepOutput({ rows: [1] });
  assert.equal(small.stored, false);
  assert.deepEqual(JSON.parse(small.body), { ok: true, error: "", output: { rows: [1] } });

  const large = packStepOutput({ rows: "x".repeat(1_100_000) });
  assert.equal(large.stored, true);
  assert.deepEqual(JSON.parse(large.body), { ok: true, error: "", stored: true });
});
