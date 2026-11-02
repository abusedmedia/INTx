import assert from "node:assert/strict";
import test from "node:test";
import { editableSections, editSection, parseSectionList, sectionForPath, visibleSections } from "./sections.ts";

test("an admin can open every section", () => {
  assert.deepEqual(visibleSections(true, []), [
    "apps",
    "agents",
    "skills",
    "tools",
    "tables",
    "activities",
    "settings",
  ]);
  assert.deepEqual(visibleSections(true, ["agents"]), [
    "apps",
    "agents",
    "skills",
    "tools",
    "tables",
    "activities",
    "settings",
  ]);
});

test("a person in no group opens no section", () => {
  assert.deepEqual(visibleSections(false, []), []);
});

test("a group member can open the union of checked sections", () => {
  assert.deepEqual(visibleSections(false, ["agents", null, "tools", "agents"]), ["agents", "tools"]);
  assert.deepEqual(visibleSections(false, ["tables", "settings"]), ["tables", "settings"]);
  assert.deepEqual(visibleSections(false, ["activities"]), ["activities"]);
  assert.deepEqual(visibleSections(false, [null]), []);
});

test("editing follows each section a person belongs to", () => {
  assert.deepEqual(editableSections(true, []), [
    "apps",
    "agents",
    "skills",
    "tools",
    "tables",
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
});

test("editing is the change to an item in one section", () => {
  assert.equal(editSection("PATCH", "/api/agents/abc"), "agents");
  assert.equal(editSection("DELETE", "/api/agents/abc"), "agents");
  assert.equal(editSection("PUT", "/api/agents/abc/tools"), "agents");
  assert.equal(editSection("PUT", "/api/agents/abc/triggers"), "agents");
  assert.equal(editSection("POST", "/api/agents/abc/api-token"), "agents");
  assert.equal(editSection("POST", "/api/agents"), null);
  assert.equal(editSection("POST", "/api/agents/abc/messages"), null);
  assert.equal(editSection("DELETE", "/api/agents/abc/messages"), null);
  assert.equal(editSection("POST", "/api/agents/abc/fork"), null);
  assert.equal(editSection("POST", "/api/agents/abc/run"), null);
  assert.equal(editSection("POST", "/api/agents/abc/stop"), null);
  assert.equal(editSection("POST", "/api/apps/abc/messages"), "apps");
  assert.equal(editSection("POST", "/api/apps/abc/versions/v1/restore"), "apps");
  assert.equal(editSection("PUT", "/api/apps/abc/tools"), "apps");
  assert.equal(editSection("PUT", "/api/apps/abc/agents"), "apps");
  assert.equal(editSection("PATCH", "/api/apps/abc"), "apps");
  assert.equal(editSection("DELETE", "/api/apps/abc"), "apps");
  assert.equal(editSection("POST", "/api/apps"), null);
  assert.equal(editSection("POST", "/api/apps/abc/calls"), null);
  assert.equal(editSection("PUT", "/api/admin/tools"), "tools");
  assert.equal(editSection("PATCH", "/api/admin/tools/add_numbers"), "tools");
  assert.equal(editSection("POST", "/api/admin/tools/add_numbers/messages"), "tools");
  assert.equal(editSection("PUT", "/api/admin/tools/add_numbers/triggers"), "tools");
  assert.equal(editSection("POST", "/api/admin/tools/add_numbers/api-token"), "tools");
  assert.equal(editSection("POST", "/api/admin/tools/add_numbers/test"), null);
  assert.equal(editSection("GET", "/api/admin/tools/add_numbers/mcp"), null);
  assert.equal(editSection("DELETE", "/api/admin/tools/add_numbers"), "tools");
  assert.equal(editSection("POST", "/api/admin/tools"), null);
  assert.equal(editSection("DELETE", "/api/skills/abc"), "skills");
  assert.equal(editSection("PATCH", "/api/skills/abc"), "skills");
  assert.equal(editSection("PUT", "/api/skills/abc/shares"), "skills");
  assert.equal(editSection("POST", "/api/skills/abc/files"), "skills");
  assert.equal(editSection("PATCH", "/api/skills/abc/files/file-1"), "skills");
  assert.equal(editSection("DELETE", "/api/skills/abc/files/file-1"), "skills");
  assert.equal(editSection("POST", "/api/skills"), null);
  assert.equal(editSection("GET", "/api/skills/abc"), null);
  assert.equal(editSection("DELETE", "/api/tables/app/abc"), "tables");
  assert.equal(editSection("GET", "/api/tables"), null);
  assert.equal(editSection("GET", "/api/activities"), null);
  assert.equal(editSection("DELETE", "/api/activities/abc"), null);
  assert.equal(editSection("PUT", "/api/admin/settings"), "settings");
  assert.equal(editSection("POST", "/api/admin/groups"), "settings");
  assert.equal(editSection("GET", "/api/admin/groups"), null);
  assert.equal(editSection("GET", "/api/session"), null);
});

test("a section list only accepts the main sections", () => {
  assert.deepEqual(parseSectionList(["tools", "tools", "settings"]), ["tools", "settings"]);
  assert.deepEqual(parseSectionList(["tables"]), ["tables"]);
  assert.equal(parseSectionList(["billing"]), null);
  assert.equal(parseSectionList("tools"), null);
});

test("a request maps to the section it opens", () => {
  assert.equal(sectionForPath("GET", "/api/apps/abc"), "apps");
  assert.equal(sectionForPath("POST", "/api/agents"), "agents");
  assert.equal(sectionForPath("POST", "/api/agents/abc/fork"), "agents");
  assert.equal(sectionForPath("POST", "/api/agents/abc/run"), null);
  assert.equal(sectionForPath("GET", "/api/agents/abc/runs/run-1"), null);
  assert.equal(sectionForPath("POST", "/api/tools/add_numbers/run"), null);
  assert.equal(sectionForPath("PUT", "/api/admin/tools"), "tools");
  assert.equal(sectionForPath("POST", "/api/admin/tools"), "tools");
  assert.equal(sectionForPath("POST", "/api/admin/tools/add_numbers/test"), "tools");
  assert.equal(sectionForPath("GET", "/api/admin/tools/add_numbers/mcp"), "tools");
  assert.equal(sectionForPath("DELETE", "/api/admin/tools/add_numbers"), "tools");
  assert.equal(sectionForPath("GET", "/api/skills"), "skills");
  assert.equal(sectionForPath("POST", "/api/skills/abc/files"), "skills");
  assert.equal(sectionForPath("GET", "/api/activities"), "activities");
  assert.equal(sectionForPath("GET", "/api/activities/abc"), "activities");
  assert.equal(sectionForPath("GET", "/api/tables"), "tables");
  assert.equal(sectionForPath("DELETE", "/api/tables/abc"), "tables");
  assert.equal(sectionForPath("GET", "/api/admin/groups"), "settings");
  assert.equal(sectionForPath("GET", "/api/session"), null);
});
