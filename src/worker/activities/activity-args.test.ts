import assert from "node:assert/strict";
import test from "node:test";
import { readActivityListArgs, readAppAccessSource, readAppEventName, readTrackedSource } from "./activity-args.ts";

test("app open source stays apps, chat, or public", () => {
  assert.equal(readAppAccessSource("chat", "apps"), "chat");
  assert.equal(readAppAccessSource("public", "apps"), "public");
  assert.equal(readAppAccessSource("preview", "apps"), "apps");
  assert.equal(readAppAccessSource(undefined, "public"), "public");
});

test("a named activity is a short label", () => {
  assert.deepEqual(readAppEventName("  Invoices tab  "), { name: "Invoices tab" });
  assert.deepEqual(readAppEventName("   "), { error: "Name the activity." });
  assert.deepEqual(readAppEventName("x".repeat(81)), { error: "Name the activity in 80 characters or fewer." });
  assert.equal(readTrackedSource("chat"), "chat");
  assert.equal(readTrackedSource("public"), "apps");
});

test("activity list args accept an id, a limit, and an ISO since", () => {
  assert.deepEqual(readActivityListArgs(undefined, "appId"), { id: "", limit: 50, since: "" });
  assert.deepEqual(readActivityListArgs({ appId: " app-1 ", limit: 10, since: "2026-01-02T00:00:00.000Z" }, "appId"), {
    id: "app-1",
    limit: 10,
    since: "2026-01-02T00:00:00.000Z",
  });
  assert.deepEqual(readActivityListArgs({ limit: 0 }, "toolKey"), { error: "Limit is a whole number from 1 to 100." });
  assert.deepEqual(readActivityListArgs({ since: "yesterday" }, "agentId"), { error: "Since is an ISO time." });
});
