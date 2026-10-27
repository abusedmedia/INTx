import assert from "node:assert/strict";
import test from "node:test";
import { applyPermalink, permalinkId } from "./permalink.ts";

test("reads the short permalink and still accepts the long one", () => {
  assert.equal(permalinkId("?a=agent-1", "a"), "agent-1");
  assert.equal(permalinkId("?agent=agent-1", "a"), "agent-1");
  assert.equal(permalinkId("?a=kept&agent=old", "a"), "kept");
  assert.equal(permalinkId("?i=page-1", "i"), "page-1");
  assert.equal(permalinkId("?interface=page-1", "i"), "page-1");
  assert.equal(permalinkId("", "i"), null);
});

test("writes the short permalink and drops the long one", () => {
  const agent = new URL("http://localhost/?agent=old");
  applyPermalink(agent, "a", "agent-1");
  assert.equal(agent.search, "?a=agent-1");

  const cleared = new URL("http://localhost/apps?i=page-1&interface=old");
  applyPermalink(cleared, "i", null);
  assert.equal(cleared.search, "");
});
