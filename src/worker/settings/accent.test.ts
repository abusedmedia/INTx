import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ACCENT, isAccentColor } from "../../accent.ts";

test("accepts a Mantine accent name", () => {
  assert.equal(isAccentColor("teal"), true);
  assert.equal(isAccentColor(DEFAULT_ACCENT), true);
});

test("rejects an unknown accent", () => {
  assert.equal(isAccentColor(""), false);
  assert.equal(isAccentColor("crimson"), false);
});
