import assert from "node:assert/strict";
import test from "node:test";
import { readAppCall } from "./app-call-input.ts";
import { INTERFACE_STORE_KEY, MAX_INTERFACE_STORE_VALUE } from "./app-store.ts";

test("rejects a call that is not a tool or an agent", () => {
  assert.deepEqual(readAppCall({ kind: "fetch", url: "https://example.com" }), {
    error: "That call is not available.",
  });
  assert.deepEqual(readAppCall(null), { error: "That call is not available." });
});

test("reads a tool call and refuses a raw name or a list of arguments", () => {
  assert.deepEqual(readAppCall({ kind: "tool", name: "current_datetime", args: { zone: "UTC" } }), {
    kind: "tool",
    name: "current_datetime",
    args: { zone: "UTC" },
  });
  assert.deepEqual(readAppCall({ kind: "tool", name: "current_datetime" }), {
    kind: "tool",
    name: "current_datetime",
    args: {},
  });
  assert.deepEqual(readAppCall({ kind: "tool", name: "https://example.com", args: {} }), {
    error: "That tool is not available.",
  });
  assert.deepEqual(readAppCall({ kind: "tool", name: "current_datetime", args: ["UTC"] }), {
    error: "The tool input must be an object.",
  });
});

test("interface_store may carry a larger write than other tools", () => {
  const value = { pad: "x".repeat(12_000) };
  const storeCall = readAppCall({ kind: "tool", name: INTERFACE_STORE_KEY, args: { action: "write", value } });
  assert.equal("error" in storeCall, false);
  const other = readAppCall({
    kind: "tool",
    name: "current_datetime",
    args: { pad: "x".repeat(MAX_INTERFACE_STORE_VALUE) },
  });
  assert.deepEqual(other, { error: "The tool input is too large." });
});

test("reads an agent call when the id and the input fit", () => {
  assert.deepEqual(readAppCall({ kind: "agent", agentId: "abc-123", input: " Summarize " }), {
    kind: "agent",
    agentId: "abc-123",
    input: "Summarize",
  });
  assert.deepEqual(readAppCall({ kind: "agent", agentId: "abc-123", input: " " }), {
    kind: "agent",
    agentId: "abc-123",
    input: "",
  });
  assert.deepEqual(readAppCall({ kind: "agent", agentId: "abc-123", input: { q: "SpaceX" } }), {
    kind: "agent",
    agentId: "abc-123",
    input: '{"q":"SpaceX"}',
  });
  assert.equal("error" in readAppCall({ kind: "agent", agentId: "has space", input: "Hi" }), true);
});

test("reads a database call as an object and leaves an agent call as text", () => {
  assert.deepEqual(readAppCall({ kind: "agent-db", agentId: "abc-123", name: "list", args: { city: "Ada" } }), {
    kind: "agent-db",
    agentId: "abc-123",
    name: "list",
    args: { city: "Ada" },
  });
  assert.deepEqual(readAppCall({ kind: "agent-db", agentId: "abc-123", args: { city: "Ada" } }), {
    kind: "agent-db",
    agentId: "abc-123",
    name: "",
    args: { city: "Ada" },
  });
  assert.deepEqual(readAppCall({ kind: "agent-db", agentId: "abc-123" }), {
    kind: "agent-db",
    agentId: "abc-123",
    name: "",
    args: {},
  });
  assert.deepEqual(readAppCall({ kind: "agent-db", agentId: "abc-123", name: "has space" }), {
    error: "Name the database call.",
  });
  assert.deepEqual(readAppCall({ kind: "agent-db", agentId: "abc-123", args: ["Ada"] }), {
    error: "The database input must be an object.",
  });
  assert.deepEqual(readAppCall({ kind: "agent", agentId: "abc-123", input: { city: "Ada" } }), {
    kind: "agent",
    agentId: "abc-123",
    input: '{"city":"Ada"}',
  });
});
