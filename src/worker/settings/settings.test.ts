import assert from "node:assert/strict";
import test from "node:test";
import { isModelId } from "./settings.ts";

test("accepts a Workers AI model id", () => {
  assert.equal(isModelId("@cf/meta/llama-3.3-70b-instruct-fp8-fast"), true);
});

test("rejects a blank or unscoped model", () => {
  assert.equal(isModelId(""), false);
  assert.equal(isModelId("llama"), false);
  assert.equal(isModelId("@"), false);
});
