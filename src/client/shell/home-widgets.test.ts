import assert from "node:assert/strict";
import test from "node:test";
import { HOME_SECTION, homeSections } from "./home-widgets.ts";

test("home widgets follow the sections this person can open", () => {
  assert.deepEqual(homeSections(["agents", "apps"]), ["apps", "agents"]);
  assert.deepEqual(homeSections(["settings", "tools", "activities", "workflows", "agents", "apps"]), [
    "apps",
    "agents",
    "tools",
    "workflows",
    "activities",
    "settings",
  ]);
  assert.deepEqual(homeSections([]), []);
});

test("each home widget opens that section", () => {
  assert.deepEqual(
    homeSections(["apps", "agents", "tools", "workflows", "activities", "settings"]).map((id) => HOME_SECTION[id].href),
    ["/apps", "/agents", "/tools", "/workflows", "/activities", "/settings"],
  );
});
