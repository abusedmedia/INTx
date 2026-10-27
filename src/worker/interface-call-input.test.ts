import assert from "node:assert/strict";
import test from "node:test";
import { readInterfaceCall } from "./interface-call-input.ts";
import { INTERFACE_STORE_KEY, MAX_INTERFACE_STORE_VALUE } from "./interface-store.ts";

test("rejects a call that is not a tool or an agent", () => {
  assert.deepEqual(readInterfaceCall({ kind: "fetch", url: "https://example.com" }), {
    error: "That call is not available.",
  });
  assert.deepEqual(readInterfaceCall(null), { error: "That call is not available." });
});

test("reads a tool call and refuses a raw name or a list of arguments", () => {
  assert.deepEqual(readInterfaceCall({ kind: "tool", name: "current_datetime", args: { zone: "UTC" } }), {
    kind: "tool",
    name: "current_datetime",
    args: { zone: "UTC" },
  });
  assert.deepEqual(readInterfaceCall({ kind: "tool", name: "current_datetime" }), {
    kind: "tool",
    name: "current_datetime",
    args: {},
  });
  assert.deepEqual(readInterfaceCall({ kind: "tool", name: "https://example.com", args: {} }), {
    error: "That tool is not available.",
  });
  assert.deepEqual(readInterfaceCall({ kind: "tool", name: "current_datetime", args: ["UTC"] }), {
    error: "The tool input must be an object.",
  });
});

test("interface_store may carry a larger write than other tools", () => {
  const value = { pad: "x".repeat(12_000) };
  const storeCall = readInterfaceCall({ kind: "tool", name: INTERFACE_STORE_KEY, args: { action: "write", value } });
  assert.equal("error" in storeCall, false);
  const other = readInterfaceCall({
    kind: "tool",
    name: "current_datetime",
    args: { pad: "x".repeat(MAX_INTERFACE_STORE_VALUE) },
  });
  assert.deepEqual(other, { error: "The tool input is too large." });
});

test("reads an agent call when the id and the input fit", () => {
  assert.deepEqual(readInterfaceCall({ kind: "agent", agentId: "abc-123", input: " Summarize " }), {
    kind: "agent",
    agentId: "abc-123",
    input: "Summarize",
  });
  assert.equal("error" in readInterfaceCall({ kind: "agent", agentId: "has space", input: "Hi" }), true);
  assert.equal("error" in readInterfaceCall({ kind: "agent", agentId: "abc", input: " " }), true);
});
