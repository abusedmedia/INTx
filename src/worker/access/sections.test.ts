import assert from "node:assert/strict";
import test from "node:test";
import {
  editableSections,
  editSection,
  normalizeGroupEditing,
  parseSectionList,
  sectionForPath,
  visibleSections,
} from "./sections.ts";

test("an admin can open every section", () => {
  assert.deepEqual(visibleSections(true, []), [
    "agents",
    "apps",
    "workflows",
    "tools",
    "models",
    "activities",
    "settings",
  ]);
  assert.deepEqual(visibleSections(true, ["agents"]), [
    "agents",
    "apps",
    "workflows",
    "tools",
    "models",
    "activities",
    "settings",
  ]);
});

test("a person in no group opens no section", () => {
  assert.deepEqual(visibleSections(false, []), []);
});

test("a group member can open the union of checked sections", () => {
  assert.deepEqual(visibleSections(false, ["agents", null, "tools", "agents"]), ["agents", "tools"]);
  assert.deepEqual(visibleSections(false, ["settings"]), ["settings"]);
  assert.deepEqual(visibleSections(false, ["tables", "settings"]), ["settings"]);
  assert.deepEqual(visibleSections(false, ["activities"]), ["activities"]);
  assert.deepEqual(visibleSections(false, ["models"]), ["models"]);
  assert.deepEqual(visibleSections(false, [null]), []);
});

test("editing follows each section a person belongs to", () => {
  assert.deepEqual(editableSections(true, []), [
    "agents",
    "apps",
    "workflows",
    "tools",
    "models",
    "activities",
    "settings",
  ]);
  assert.deepEqual(editableSections(false, []), []);
  assert.deepEqual(
    editableSections(false, [
      { section: "agents", editing: false },
      { section: "tools", editing: true },
      { section: "agents", editing: true },
      { section: null, editing: false },
    ]),
    ["agents", "tools"],
  );
  assert.deepEqual(editableSections(false, [{ section: "apps", editing: false }]), []);
  assert.deepEqual(editableSections(false, [{ section: "activities", editing: true }]), []);
  assert.deepEqual(editableSections(false, [{ section: "models", editing: true }]), ["models"]);
});

test("group editing skips Activities and keeps Models", () => {
  assert.deepEqual(normalizeGroupEditing(["apps", "activities"], ["apps", "activities"]), ["apps"]);
  assert.deepEqual(normalizeGroupEditing(["activities"], ["activities"]), []);
  assert.deepEqual(normalizeGroupEditing(["models", "activities"], ["models", "activities"]), ["models"]);
});

test("editing is the change to an item in one section", () => {
  assert.equal(editSection("PATCH", "/api/agents/abc"), "agents");
  assert.equal(editSection("PATCH", "/api/agents/abc/interface"), "agents");
  assert.equal(editSection("POST", "/api/agents/abc/interface/versions/v1/restore"), "agents");
  assert.equal(editSection("DELETE", "/api/agents/abc"), "agents");
  assert.equal(editSection("PUT", "/api/agents/abc/tools"), "agents");
  assert.equal(editSection("PUT", "/api/agents/abc/agents"), "agents");
  assert.equal(editSection("PUT", "/api/agents/abc/workflows"), "agents");
  assert.equal(editSection("PUT", "/api/agents/abc/triggers"), "agents");
  assert.equal(editSection("PUT", "/api/agents/abc/database"), "agents");
  assert.equal(editSection("PUT", "/api/agents/abc/files"), "agents");
  assert.equal(editSection("POST", "/api/agents/abc/database-proposal"), "agents");
  assert.equal(editSection("POST", "/api/agents/abc/api-token"), "agents");
  assert.equal(editSection("GET", "/api/agents/abc/export"), "agents");
  assert.equal(editSection("POST", "/api/agents"), null);
  assert.equal(editSection("POST", "/api/agents/abc/messages"), null);
  assert.equal(editSection("DELETE", "/api/agents/abc/messages"), null);
  assert.equal(editSection("POST", "/api/agents/abc/fork"), null);
  assert.equal(editSection("POST", "/api/agents/abc/run"), null);
  assert.equal(editSection("POST", "/api/agents/abc/schedule/test"), null);
  assert.equal(editSection("POST", "/api/agents/abc/stop"), null);
  assert.equal(editSection("POST", "/api/apps/abc/versions/v1/restore"), "apps");
  assert.equal(editSection("GET", "/api/apps/abc/export"), "apps");
  assert.equal(editSection("PUT", "/api/apps/abc/tools"), "apps");
  assert.equal(editSection("PUT", "/api/apps/abc/agents"), "apps");
  assert.equal(editSection("PUT", "/api/apps/abc/workflows"), "apps");
  assert.equal(editSection("PATCH", "/api/apps/abc"), "apps");
  assert.equal(editSection("DELETE", "/api/apps/abc"), "apps");
  assert.equal(editSection("POST", "/api/apps"), null);
  assert.equal(editSection("POST", "/api/apps/abc/calls"), null);
  assert.equal(editSection("PUT", "/api/admin/tools"), "tools");
  assert.equal(editSection("PATCH", "/api/admin/tools/add_numbers"), "tools");
  assert.equal(editSection("POST", "/api/admin/tools/add_numbers/messages"), "tools");
  assert.equal(editSection("PUT", "/api/admin/tools/add_numbers/triggers"), "tools");
  assert.equal(editSection("PUT", "/api/admin/tools/add_numbers/presets"), "tools");
  assert.equal(editSection("POST", "/api/admin/tools/add_numbers/api-token"), "tools");
  assert.equal(editSection("POST", "/api/admin/tools/add_numbers/cache/purge"), "tools");
  assert.equal(editSection("POST", "/api/admin/tools/add_numbers/oauth"), "tools");
  assert.equal(editSection("DELETE", "/api/admin/tools/add_numbers/oauth"), "tools");
  assert.equal(editSection("GET", "/api/admin/tools/add_numbers/export"), "tools");
  assert.equal(editSection("POST", "/api/admin/tools/add_numbers/test"), null);
  assert.equal(editSection("GET", "/api/admin/tools/add_numbers/mcp"), null);
  assert.equal(editSection("DELETE", "/api/admin/tools/add_numbers"), "tools");
  assert.equal(editSection("POST", "/api/admin/tools"), null);
  assert.equal(editSection("PATCH", "/api/workflows/abc"), "workflows");
  assert.equal(editSection("DELETE", "/api/workflows/abc"), "workflows");
  assert.equal(editSection("PUT", "/api/workflows/abc/triggers"), "workflows");
  assert.equal(editSection("POST", "/api/workflows/abc/api-token"), "workflows");
  assert.equal(editSection("GET", "/api/workflows/abc/export"), "workflows");
  assert.equal(editSection("GET", "/api/workflows/abc/messages"), null);
  assert.equal(editSection("POST", "/api/workflows"), null);
  assert.equal(editSection("POST", "/api/workflows/abc/jobs"), null);
  assert.equal(editSection("POST", "/api/workflows/abc/jobs/job-1/stop"), null);
  assert.equal(editSection("POST", "/api/workflows/abc/steps/test"), null);
  assert.equal(editSection("GET", "/api/models"), null);
  assert.equal(editSection("PUT", "/api/models"), "models");
  assert.equal(editSection("POST", "/api/models/providers"), "models");
  assert.equal(editSection("PATCH", "/api/models/providers/groq"), "models");
  assert.equal(editSection("DELETE", "/api/models/providers/groq"), "models");
  assert.equal(editSection("GET", "/api/models/providers/openai/export"), "models");
  assert.equal(editSection("GET", "/api/models/providers/groq"), null);
  assert.equal(editSection("GET", "/api/activities"), null);
  assert.equal(editSection("DELETE", "/api/activities/abc"), null);
  assert.equal(editSection("PUT", "/api/admin/settings"), "settings");
  assert.equal(editSection("POST", "/api/admin/groups"), "settings");
  assert.equal(editSection("POST", "/api/admin/promote"), "settings");
  assert.equal(editSection("GET", "/api/admin/groups"), null);
  assert.equal(editSection("GET", "/api/admin/promote"), null);
  assert.equal(editSection("GET", "/api/session"), null);
});

test("a section list only accepts the main sections", () => {
  assert.deepEqual(parseSectionList(["tools", "tools", "settings"]), ["tools", "settings"]);
  assert.equal(parseSectionList(["tables"]), null);
  assert.equal(parseSectionList(["billing"]), null);
  assert.equal(parseSectionList(["skills"]), null);
  assert.equal(parseSectionList("tools"), null);
});

test("a request maps to the section it opens", () => {
  assert.equal(sectionForPath("GET", "/api/apps/abc"), "apps");
  assert.equal(sectionForPath("POST", "/api/agents"), "agents");
  assert.equal(sectionForPath("POST", "/api/agents/abc/fork"), "agents");
  assert.equal(sectionForPath("POST", "/api/agents/abc/run"), null);
  assert.equal(sectionForPath("POST", "/api/agents/abc/schedule/test"), "agents");
  assert.equal(sectionForPath("GET", "/api/agents/abc/runs/run-1"), null);
  assert.equal(sectionForPath("POST", "/api/tools/add_numbers/run"), null);
  assert.equal(sectionForPath("POST", "/api/workflows/abc/run"), null);
  assert.equal(sectionForPath("GET", "/api/workflows/abc/runs/job-1"), null);
  assert.equal(sectionForPath("GET", "/api/workflows"), "workflows");
  assert.equal(sectionForPath("POST", "/api/workflows/abc/jobs"), "workflows");
  assert.equal(sectionForPath("POST", "/api/workflows/abc/jobs/job-1/stop"), "workflows");
  assert.equal(sectionForPath("POST", "/api/workflows/abc/steps/test"), "workflows");
  assert.equal(sectionForPath("PUT", "/api/admin/tools"), "tools");
  assert.equal(sectionForPath("POST", "/api/admin/tools"), "tools");
  assert.equal(sectionForPath("POST", "/api/admin/tools/add_numbers/test"), "tools");
  assert.equal(sectionForPath("GET", "/api/admin/tools/add_numbers/mcp"), "tools");
  assert.equal(sectionForPath("DELETE", "/api/admin/tools/add_numbers"), "tools");
  assert.equal(sectionForPath("GET", "/api/skills"), null);
  assert.equal(sectionForPath("GET", "/api/models"), "models");
  assert.equal(sectionForPath("PUT", "/api/models"), "models");
  assert.equal(sectionForPath("GET", "/api/activities"), "activities");
  assert.equal(sectionForPath("GET", "/api/activities/abc"), "activities");
  assert.equal(sectionForPath("GET", "/api/admin/groups"), "settings");
  assert.equal(sectionForPath("GET", "/api/admin/promote"), "settings");
  assert.equal(sectionForPath("POST", "/api/admin/promote"), "settings");
  assert.equal(sectionForPath("GET", "/api/session"), null);
  assert.equal(sectionForPath("GET", "/api/me/sidebar-order/apps"), "apps");
  assert.equal(sectionForPath("PUT", "/api/me/sidebar-order/agents"), "agents");
  assert.equal(sectionForPath("PUT", "/api/me/sidebar-order/tools"), "tools");
  assert.equal(sectionForPath("GET", "/api/me/sidebar-order/settings"), null);
  assert.equal(sectionForPath("GET", "/api/me/sidebar-order/workflows"), null);
  assert.equal(editSection("PUT", "/api/me/sidebar-order/apps"), null);
  assert.equal(sectionForPath("GET", "/api/pub/550e8400-e29b-41d4-a716-446655440000"), null);
  assert.equal(sectionForPath("POST", "/api/pub/550e8400-e29b-41d4-a716-446655440000/calls"), null);
  assert.equal(editSection("POST", "/api/pub/550e8400-e29b-41d4-a716-446655440000/calls"), null);
});
