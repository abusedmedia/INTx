import assert from "node:assert/strict";
import test from "node:test";
import { HOME_SECTION, homeSections } from "./home-widgets.ts";

test("home widgets follow the sections this person can open", () => {
  assert.deepEqual(homeSections(["agents", "apps"]), ["agents", "apps"]);
  assert.deepEqual(
    homeSections(["settings", "tools", "models", "activities", "workflows", "agents", "apps"]),
    ["agents", "apps", "workflows", "tools", "models", "activities", "settings"],
  );
  assert.deepEqual(homeSections([]), []);
});

test("each home widget opens that section", () => {
  assert.deepEqual(
    homeSections(["apps", "agents", "tools", "workflows", "models", "activities", "settings"]).map(
      (id) => HOME_SECTION[id].href,
    ),
    ["/agents", "/apps", "/workflows", "/tools", "/models", "/activities", "/settings"],
  );
});
