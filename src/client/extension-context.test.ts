import assert from "node:assert/strict";
import test from "node:test";
import { appLocationFromHash, extensionSectionTarget } from "./extension-context.ts";

test("an empty extension hash opens agents", () => {
  assert.deepEqual(appLocationFromHash(""), { pathname: "/agents", search: "" });
  assert.deepEqual(appLocationFromHash("#"), { pathname: "/agents", search: "" });
  assert.deepEqual(appLocationFromHash("#agents"), { pathname: "/agents", search: "" });
});

test("the extension hash is the app path", () => {
  assert.deepEqual(appLocationFromHash("#/apps"), { pathname: "/apps", search: "" });
  assert.deepEqual(appLocationFromHash("#/interfaces?i=page-1"), { pathname: "/interfaces", search: "?i=page-1" });
  assert.deepEqual(appLocationFromHash("#/agents?a=agent-1"), { pathname: "/agents", search: "?a=agent-1" });
  assert.deepEqual(appLocationFromHash("#/"), { pathname: "/", search: "" });
});

test("a section click stays on the extension panel", () => {
  assert.equal(
    extensionSectionTarget("/panel.html", "", "#/agents", "/apps"),
    "/panel.html#/apps",
  );
  assert.equal(
    extensionSectionTarget("/panel.html", "", "#/agents?a=agent-1", "/settings"),
    "/panel.html#/settings",
  );
});

test("the current section does not rewrite the extension hash", () => {
  assert.equal(extensionSectionTarget("/panel.html", "", "#/agents?a=agent-1", "/agents"), null);
  assert.equal(extensionSectionTarget("/panel.html", "", "", "/agents"), null);
  assert.equal(extensionSectionTarget("/panel.html", "", "#/apps", "https://example.com/tools"), null);
});
