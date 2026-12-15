import assert from "node:assert/strict";
import test from "node:test";
import {
  editableSettingsPages,
  editSettingsPagesForSettingsPut,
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
  assert.deepEqual(normalizeGroupSettingsEditing(["users", "cost"], ["users", "cost", "agents"]), ["users", "cost"]);
  assert.equal(parseSettingsPageList(["model"]), null);
});

test("default models are an Agents settings edit", () => {
  assert.deepEqual(editSettingsPagesForSettingsPut({ agentPrompt: "Hello" }), ["agents"]);
  assert.deepEqual(editSettingsPagesForSettingsPut({ appModel: { provider: "openai", model: "gpt-4o" } }), ["agents"]);
  assert.deepEqual(editSettingsPagesForSettingsPut({ agentModel: { provider: "openai", model: "gpt-4o" } }), ["agents"]);
});

test("admin settings routes map to settings pages", () => {
  assert.deepEqual(openSettingsPagesForPath("GET", "/api/admin/settings"), ["agents"]);
  assert.deepEqual(openSettingsPagesForPath("GET", "/api/admin/groups"), ["groups"]);
  assert.deepEqual(openSettingsPagesForPath("GET", "/api/admin/tools/add_numbers"), []);
});

test("a settings page list only accepts grantable pages", () => {
  assert.deepEqual(parseSettingsPageList(["users", "cost"]), ["users", "cost"]);
  assert.equal(parseSettingsPageList(["profile"]), null);
  assert.equal(parseSettingsPageList(["promote"]), null);
});