import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyInputToSearch, inputFromSearch } from "./app-input-url.ts";

const schema = JSON.stringify({
  type: "object",
  properties: {
    period: { type: "string" },
    project: { type: "string" },
    count: { type: "number" },
    open: { type: "boolean" },
    i: { type: "string" },
  },
  required: ["period", "project", "count", "open", "i"],
  additionalProperties: false,
});

describe("app input url", () => {
  it("reads model fields from search and skips reserved keys", () => {
    const input = inputFromSearch(
      "?i=app-1&period=2026&project=AdA&count=2&open=true&i=ignored-as-field",
      schema,
    );
    assert.deepEqual(input, { period: "2026", project: "AdA", count: 2, open: true });
  });

  it("writes and clears only known fields", () => {
    const url = new URL("https://intx.local/apps?i=app-1&period=2025&extra=1");
    applyInputToSearch(url, schema, {
      period: "2026",
      project: "AdA",
      count: 4,
      open: false,
      i: "hack",
      unknown: "no",
    });
    assert.equal(url.searchParams.get("i"), "app-1");
    assert.equal(url.searchParams.get("period"), "2026");
    assert.equal(url.searchParams.get("project"), "AdA");
    assert.equal(url.searchParams.get("count"), "4");
    assert.equal(url.searchParams.get("open"), "false");
    assert.equal(url.searchParams.get("extra"), "1");
    assert.equal(url.searchParams.has("unknown"), false);

    applyInputToSearch(url, schema, { project: null, period: "" });
    assert.equal(url.searchParams.has("project"), false);
    assert.equal(url.searchParams.has("period"), false);
    assert.equal(url.searchParams.get("i"), "app-1");
  });
});
