import assert from "node:assert/strict";
import test from "node:test";
import {
  editableSettingsPages,
  normalizeGroupSettingsEditing,
  openSettingsPagesForPath,
  parseSettingsPageList,
  visibleSettingsPages,
} from "./settings-pages.ts";

test("every signed-in person can open profile", () => {
  assert.deepEqual(visibleSettingsPages(false, []), ["profile"]);
  assert.deepEqual(visibleSettingsPages(false, ["users", null, "agents"]), ["profile", "users", "agents"]);
  assert.deepEqual(visibleSettingsPages(true, []), [
    "profile",
    "users",
    "groups",
    "agents",
    "model",
    "cost",
    "promote",
  ]);
});

test("settings editing is unioned per page", () => {
  assert.deepEqual(
    editableSettingsPages(false, [
      { page: "users", editing: true },
      { page: "agents", editing: false },
      { page: null, editing: true },
    ]),
    ["users"],
  );
});

test("group settings editing stays on open pages", () => {
  assert.deepEqual(normalizeGroupSettingsEditing(["users", "model"], ["users", "model", "cost"]), ["users", "model"]);
});

test("admin settings routes map to settings pages", () => {
  assert.deepEqual(openSettingsPagesForPath("GET", "/api/admin/settings"), ["model", "agents"]);
  assert.deepEqual(openSettingsPagesForPath("GET", "/api/admin/groups"), ["groups"]);
  assert.deepEqual(openSettingsPagesForPath("GET", "/api/admin/tools/add_numbers"), []);
});

test("a settings page list only accepts grantable pages", () => {
  assert.deepEqual(parseSettingsPageList(["users", "cost"]), ["users", "cost"]);
  assert.equal(parseSettingsPageList(["profile"]), null);
  assert.equal(parseSettingsPageList(["promote"]), null);
});