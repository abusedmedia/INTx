import assert from "node:assert/strict";
import test from "node:test";
import { parseSidebarOrderEntries } from "./sidebar-order.ts";

test("a pin list keeps items and folders and drops a duplicate", () => {
  assert.deepEqual(
    parseSidebarOrderEntries([
      { t: "item", id: "agent-1" },
      { t: "folder", name: "  Ops  " },
      { t: "item", id: "agent-1" },
      { t: "folder", name: "Ops" },
    ]),
    [
      { t: "item", id: "agent-1" },
      { t: "folder", name: "Ops" },
    ],
  );
});

test("a pin list rejects a row that is not an item or a folder", () => {
  assert.equal("error" in parseSidebarOrderEntries({}), true);
  assert.equal("error" in parseSidebarOrderEntries([{ t: "group", id: "code" }]), true);
  assert.equal("error" in parseSidebarOrderEntries([{ t: "item", id: "" }]), true);
  assert.equal("error" in parseSidebarOrderEntries([{ t: "item", id: "has space" }]), true);
  assert.equal("error" in parseSidebarOrderEntries([{ t: "folder", name: "" }]), true);
  assert.equal("error" in parseSidebarOrderEntries([{ t: "folder", name: "x".repeat(41) }]), true);
  assert.match(
    (parseSidebarOrderEntries(Array.from({ length: 201 }, () => ({ t: "item", id: "a" }))) as { error: string })
      .error,
    /200/,
  );
});
