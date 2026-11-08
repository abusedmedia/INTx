import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { currentDateTimeLine, withCurrentDateTime } from "./system-datetime.ts";

describe("withCurrentDateTime", () => {
  const fixed = new Date("2026-11-07T14:15:30.123Z");

  it("prepends the current date and time", () => {
    const prompt = withCurrentDateTime("You are a helpful assistant.", fixed);
    assert.equal(
      prompt,
      ["Current date and time (UTC): 2026-11-07T14:15:30.123Z", "", "You are a helpful assistant."].join("\n"),
    );
  });

  it("replaces a previous date and time line", () => {
    const earlier = withCurrentDateTime("Instructions.", new Date("2026-01-01T00:00:00.000Z"));
    const later = withCurrentDateTime(earlier, fixed);
    assert.equal(
      later,
      ["Current date and time (UTC): 2026-11-07T14:15:30.123Z", "", "Instructions."].join("\n"),
    );
  });

  it("formats the line helper", () => {
    assert.equal(currentDateTimeLine(fixed), "Current date and time (UTC): 2026-11-07T14:15:30.123Z");
  });
});
