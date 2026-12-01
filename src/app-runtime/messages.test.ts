import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { INTX_SET_INPUT, readSetInputMessage } from "./messages.ts";

describe("readSetInputMessage", () => {
  it("accepts a patch of string, number, boolean, and null", () => {
    const message = readSetInputMessage({
      type: INTX_SET_INPUT,
      input: { period: "2026", count: 3, open: true, project: null },
    });
    assert.deepEqual(message, {
      type: INTX_SET_INPUT,
      input: { period: "2026", count: 3, open: true, project: null },
    });
  });

  it("rejects reserved shapes and overlong values", () => {
    assert.equal(readSetInputMessage({ type: INTX_SET_INPUT, input: [] }), null);
    assert.equal(readSetInputMessage({ type: INTX_SET_INPUT, input: { "bad-key": "x" } }), null);
    assert.equal(readSetInputMessage({ type: INTX_SET_INPUT, input: { period: { nested: true } } }), null);
    assert.equal(readSetInputMessage({ type: INTX_SET_INPUT, input: { period: "x".repeat(501) } }), null);
  });
});
