import assert from "node:assert/strict";
import test from "node:test";
import { CRON_PRESETS, cronPresetValue } from "./cron-presets.ts";

test("matches a common cron after extra space is collapsed", () => {
  assert.equal(cronPresetValue("0 3 * * *"), "0 3 * * *");
  assert.equal(cronPresetValue("  0   8 * * 1-5  "), "0 8 * * 1-5");
});

test("leaves a typed cron as custom", () => {
  assert.equal(cronPresetValue(""), "");
  assert.equal(cronPresetValue("15 4 * * *"), "");
  assert.equal(cronPresetValue("0 3 * * * extra"), "");
});

test("offers six common UTC schedules", () => {
  assert.deepEqual(
    CRON_PRESETS.map((preset) => preset.label),
    [
      "Every hour",
      "Every day at 3:00",
      "Every day at 8:00",
      "Weekdays at 8:00",
      "Every Monday at 8:00",
      "First day of the month at 3:00",
    ],
  );
});
