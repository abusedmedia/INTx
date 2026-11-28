import assert from "node:assert/strict";
import test from "node:test";
import { readTestArgs } from "./tool-test-input.ts";

test("a tool test reads one object and refuses a long payload", () => {
  assert.deepEqual(readTestArgs(undefined), { args: {} });
  assert.deepEqual(readTestArgs({ sql: "select 1" }), { args: { sql: "select 1" } });
  assert.equal(readTestArgs([1]).error, "Enter the input as an object.");
  assert.equal(readTestArgs("select 1").error, "Enter the input as an object.");
  assert.equal(readTestArgs({ sql: "x".repeat(500_001) }).error, "The input is too long.");
  assert.equal("error" in readTestArgs({ sql: "x".repeat(12_001) }), false);
});
