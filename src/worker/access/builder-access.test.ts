import assert from "node:assert/strict";
import test from "node:test";
import { sectionAccessMessage } from "./section-access.ts";

test("a closed section is refused before Editing", () => {
  assert.equal(sectionAccessMessage(false, false, "read"), "This section is not open to you.");
  assert.equal(sectionAccessMessage(false, false, "write"), "This section is not open to you.");
  assert.equal(sectionAccessMessage(false, true, "write"), "This section is not open to you.");
});

test("an open section can be read, and a write needs Editing", () => {
  assert.equal(sectionAccessMessage(true, false, "read"), null);
  assert.equal(sectionAccessMessage(true, false, "write"), "Editing is not open for this section.");
  assert.equal(sectionAccessMessage(true, true, "write"), null);
});
