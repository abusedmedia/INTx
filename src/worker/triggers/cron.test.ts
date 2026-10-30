import assert from "node:assert/strict";
import test from "node:test";
import { cronMatches, isCron } from "./cron.ts";

test("accepts five-field cron expressions", () => {
  assert.equal(isCron("0 8 * * 1-5"), true);
  assert.equal(isCron("*/15 * * * *"), true);
});

test("rejects names and wrong field counts", () => {
  assert.equal(isCron("@daily"), false);
  assert.equal(isCron("0 8 * *"), false);
  assert.equal(isCron("0 8 * * 1-5 extra"), false);
});

test("matches a five-field cron in UTC", () => {
  const monday = new Date(Date.UTC(2026, 9, 26, 8, 0, 30));
  const sunday = new Date(Date.UTC(2026, 9, 25, 8, 0, 0));
  assert.equal(cronMatches("0 8 * * 1-5", monday), true);
  assert.equal(cronMatches("0 8 * * 1-5", sunday), false);
  assert.equal(cronMatches("*/15 * * * *", new Date(Date.UTC(2026, 9, 26, 8, 15, 0))), true);
  assert.equal(cronMatches("*/15 * * * *", new Date(Date.UTC(2026, 9, 26, 8, 16, 0))), false);
  assert.equal(cronMatches("0 0 1 * 1", new Date(Date.UTC(2026, 10, 1, 0, 0, 0))), true);
  assert.equal(cronMatches("0 0 1 * 1", new Date(Date.UTC(2026, 10, 2, 0, 0, 0))), true);
  assert.equal(cronMatches("0 0 1 * 1", new Date(Date.UTC(2026, 10, 3, 0, 0, 0))), false);
  assert.equal(cronMatches("0 0 * * 7", new Date(Date.UTC(2026, 9, 25, 0, 0, 0))), true);
  assert.equal(cronMatches("nope", monday), false);
});
