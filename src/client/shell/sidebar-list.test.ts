import assert from "node:assert/strict";
import test from "node:test";
import {
  countSidebarSections,
  sidebarFlat,
  sidebarFolderNames,
  sidebarGroups,
  sidebarItems,
  sidebarSections,
  sidebarStatus,
} from "./sidebar-list.ts";

const items = [
  { name: "Later", createdAt: "2026-03-01T00:00:00.000Z", kind: "api" as const },
  { name: "Built in", createdAt: "", kind: "code" as const },
  { name: "Earlier", createdAt: "2026-01-01T00:00:00.000Z", kind: "api" as const },
  { name: "Private", createdAt: " ", kind: "mcp" as const },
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

test("sidebar groups keep parent order and drop empty parents", () => {
  const groups = sidebarGroups(items, "", [
    { id: "code", label: "Code", match: (item) => item.kind === "code" },
    { id: "api", label: "APIs", match: (item) => item.kind === "api" },
    { id: "mcp", label: "MCPs", match: (item) => item.kind === "mcp" },
    { id: "pg", label: "Postgres", match: (item) => item.kind === ("pg" as never) },
  ]);
  assert.deepEqual(
    groups.map((group) => [group.id, group.items.map((item) => item.name)]),
    [
      ["code", ["Built in"]],
      ["api", ["Earlier", "Later"]],
      ["mcp", ["Private"]],
    ],
  );
});

test("sidebar groups respect the name filter", () => {
  const groups = sidebarGroups(items, "lat", [
    { id: "api", label: "APIs", match: (item) => item.kind === "api" },
    { id: "mcp", label: "MCPs", match: (item) => item.kind === "mcp" },
  ]);
  assert.deepEqual(
    groups.map((group) => [group.id, group.items.map((item) => item.name)]),
    [["api", ["Later"]]],
  );
});

test("sidebar flat keeps one unlabeled group for Agents and Apps", () => {
  assert.deepEqual(sidebarFlat(items, "ear").map((group) => [group.id, group.label, group.items.map((item) => item.name)]), [
    ["", "", ["Earlier"]],
  ]);
  assert.deepEqual(sidebarFlat([], ""), []);
});

test("starred items sit above folders, and foldered items leave the fallback groups", () => {
  const listed = [
    { name: "Alpha", createdAt: "2026-01-01T00:00:00.000Z", folder: "Ops", starred: false },
    { name: "Beta", createdAt: "2026-02-01T00:00:00.000Z", folder: "", starred: true },
    { name: "Gamma", createdAt: "2026-03-01T00:00:00.000Z", folder: "Team", starred: false },
    { name: "Delta", createdAt: "2026-04-01T00:00:00.000Z", folder: "", starred: false },
  ];
  const sections = sidebarSections(listed, "", [
    { id: "all", label: "", match: () => true },
  ]);
  assert.deepEqual(
    sections.starred.map((item) => item.name),
    ["Beta"],
  );
  assert.deepEqual(
    sections.folders.map((group) => [group.label, group.items.map((item) => item.name)]),
    [
      ["Ops", ["Alpha"]],
      ["Team", ["Gamma"]],
    ],
  );
  assert.deepEqual(
    sections.groups.map((group) => group.items.map((item) => item.name)),
    [["Delta"]],
  );
  assert.equal(countSidebarSections(sections), 4);
  assert.deepEqual(sidebarFolderNames(listed), ["Ops", "Team"]);
});
