import assert from "node:assert/strict";
import test from "node:test";
import { isCron } from "./cron.ts";

test("accepts five-field cron expressions", () => {
  assert.equal(isCron("0 8 * * 1-5"), true);
  assert.equal(isCron("*/15 * * * *"), true);
});

test("rejects names and wrong field counts", () => {
  assert.equal(isCron("@daily"), false);
  assert.equal(isCron("0 8 * *"), false);
  assert.equal(isCron("0 8 * * 1-5 extra"), false);
});
