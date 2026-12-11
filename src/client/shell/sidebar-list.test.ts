import assert from "node:assert/strict";
import test from "node:test";
import {
  applySidebarOrder,
  countOrderedSidebar,
  countSidebarSections,
  retainedSidebarOrder,
  sidebarFlat,
  sidebarFolderNames,
  sidebarGroups,
  sidebarItems,
  sidebarNavItems,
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

test("archived rows stay out of the sidebar until they are shown", () => {
  const rows = [
    { name: "Active", createdAt: "2026-01-01T00:00:00.000Z", archived: false },
    { name: "Hidden", createdAt: "2026-02-01T00:00:00.000Z", archived: true },
  ];
  assert.deepEqual(sidebarNavItems(rows, false).map((row) => row.name), ["Active"]);
  assert.deepEqual(sidebarNavItems(rows, true).map((row) => row.name), ["Active", "Hidden"]);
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

const ordered = [
  { id: "alpha", name: "Alpha", createdAt: "2026-01-01T00:00:00.000Z", folder: "Ops", starred: false },
  { id: "beta", name: "Beta", createdAt: "2026-02-01T00:00:00.000Z", folder: "", starred: true },
  { id: "gamma", name: "Gamma", createdAt: "2026-03-01T00:00:00.000Z", folder: "Ops", starred: false },
  { id: "delta", name: "Delta", createdAt: "2026-04-01T00:00:00.000Z", folder: "", starred: false, kind: "api" as const },
];

const flat = [{ id: "", label: "", match: () => true }];

test("an empty pin list keeps the automatic sections", () => {
  const view = applySidebarOrder(ordered, "", flat, [], (item) => item.id);
  assert.deepEqual(view.pinned, []);
  assert.deepEqual(view.auto.starred.map((item) => item.id), ["beta"]);
  assert.deepEqual(
    view.auto.folders.map((group) => [group.label, group.items.map((item) => item.id)]),
    [["Ops", ["alpha", "gamma"]]],
  );
  assert.deepEqual(view.auto.groups.map((group) => group.items.map((item) => item.id)), [["delta"]]);
  assert.equal(countOrderedSidebar(view), 4);
});

test("a pinned item leaves its automatic zone, including a starred row", () => {
  const view = applySidebarOrder(ordered, "", flat, [{ t: "item", id: "beta" }], (item) => item.id);
  assert.deepEqual(
    view.pinned.map((node) => (node.t === "item" ? node.item.id : node.name)),
    ["beta"],
  );
  assert.deepEqual(view.auto.starred, []);
  assert.equal(countOrderedSidebar(view), 4);
});

test("a pinned folder moves that folder, and a pinned member leaves the rest of it", () => {
  const folder = applySidebarOrder(ordered, "", flat, [{ t: "folder", name: "Ops" }], (item) => item.id);
  assert.deepEqual(folder.auto.folders, []);
  assert.deepEqual(
    folder.pinned.map((node) => (node.t === "folder" ? node.items.map((item) => item.id) : node.id)),
    [["alpha", "gamma"]],
  );

  const member = applySidebarOrder(
    ordered,
    "",
    flat,
    [
      { t: "item", id: "alpha" },
      { t: "folder", name: "Ops" },
    ],
    (item) => item.id,
  );
  assert.deepEqual(
    member.pinned.map((node) => (node.t === "item" ? node.id : node.items.map((item) => item.id))),
    ["alpha", ["gamma"]],
  );
  assert.deepEqual(member.auto.folders, []);
});

test("an unknown pin is skipped, a duplicate is not shown twice, and the name filter hides the rest", () => {
  const view = applySidebarOrder(
    ordered,
    "",
    flat,
    [
      { t: "item", id: "missing" },
      { t: "item", id: "delta" },
      { t: "item", id: "delta" },
      { t: "folder", name: "Gone" },
    ],
    (item) => item.id,
  );
  assert.deepEqual(
    view.pinned.map((node) => (node.t === "item" ? node.id : node.name)),
    ["delta"],
  );
  assert.deepEqual(view.auto.groups, []);
  assert.deepEqual(retainedSidebarOrder(view.pinned.map((node) => ({ t: "item" as const, id: node.t === "item" ? node.id : node.name })), ordered, (item) => item.id), [
    { t: "item", id: "delta" },
  ]);

  const filtered = applySidebarOrder(ordered, "nomatch", flat, [{ t: "item", id: "beta" }], (item) => item.id);
  assert.deepEqual(filtered.pinned, []);
  assert.equal(countOrderedSidebar(filtered), 0);
});

test("a pinned tool leaves its type group", () => {
  const view = applySidebarOrder(
    ordered,
    "",
    [
      { id: "api", label: "APIs", match: (item) => item.kind === "api" },
      { id: "code", label: "Code", match: (item) => item.kind === "code" },
    ],
    [{ t: "item", id: "delta" }],
    (item) => item.id,
  );
  assert.deepEqual(view.auto.groups, []);
});
