import assert from "node:assert/strict";
import test from "node:test";
import { sidebarItems, sidebarStatus } from "./sidebar-list.ts";

const items = [
  { name: "Later", createdAt: "2026-03-01T00:00:00.000Z" },
  { name: "Built in", createdAt: "" },
  { name: "Earlier", createdAt: "2026-01-01T00:00:00.000Z" },
  { name: "Private", createdAt: " " },
];

test("sidebar lists oldest first and leaves undated items at the end", () => {
  assert.deepEqual(
    sidebarItems(items, "").map((item) => item.name),
    ["Earlier", "Later", "Built in", "Private"],
  );
});

test("the name filter matches part of the name", () => {
  assert.deepEqual(
    sidebarItems(items, "  ear ").map((item) => item.name),
    ["Earlier"],
  );
  assert.deepEqual(sidebarItems(items, "built").map((item) => item.name), ["Built in"]);
});

test("an empty list keeps its empty copy, and a filter with no hit says so", () => {
  assert.equal(sidebarStatus(true, 0, 0, "No agents yet."), null);
  assert.equal(sidebarStatus(false, 0, 0, "No agents yet."), "No agents yet.");
  assert.equal(sidebarStatus(false, 2, 0, "No agents yet."), "No matches.");
  assert.equal(sidebarStatus(false, 2, 1, "No agents yet."), null);
});
