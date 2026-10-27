import assert from "node:assert/strict";
import test from "node:test";
import { formatDuration, relativeTime } from "./relative-time.ts";

const now = Date.parse("2026-10-22T12:00:00.000Z");

test("a recent reply reads as a compact age", () => {
  assert.equal(relativeTime("2026-10-22T11:59:10.000Z", now), "just now");
  assert.equal(relativeTime("2026-10-22T11:45:00.000Z", now), "15m ago");
  assert.equal(relativeTime("2026-10-22T10:00:00.000Z", now), "2h ago");
  assert.equal(relativeTime("2026-10-20T12:00:00.000Z", now), "2d ago");
  assert.equal(relativeTime("2026-10-01T12:00:00.000Z", now), "3w ago");
  assert.equal(relativeTime("2026-08-01T12:00:00.000Z", now), "2mo ago");
  assert.equal(relativeTime("2024-10-22T12:00:00.000Z", now), "2y ago");
});

test("a run duration reads in hours, minutes, and seconds", () => {
  const start = "2026-10-22T12:00:00.000Z";
  assert.equal(formatDuration(start, "2026-10-22T12:00:00.400Z", now), "<1s");
  assert.equal(formatDuration(start, "2026-10-22T12:00:12.000Z", now), "12s");
  assert.equal(formatDuration(start, "2026-10-22T12:01:00.000Z", now), "1m");
  assert.equal(formatDuration(start, "2026-10-22T12:01:04.000Z", now), "1m 4s");
  assert.equal(formatDuration(start, "2026-10-22T14:00:00.000Z", now), "2h");
  assert.equal(formatDuration(start, "2026-10-22T14:05:00.000Z", now), "2h 5m");
  assert.equal(formatDuration(start, null, Date.parse("2026-10-22T12:00:45.000Z")), "45s");
  assert.equal(formatDuration("not-a-date", start, now), "");
});

test("a clock ahead of the message still reads as just now", () => {
  assert.equal(relativeTime("2026-10-22T12:05:00.000Z", now), "just now");
  assert.equal(relativeTime("not-a-date", now), "");
});
