import assert from "node:assert/strict";
import test from "node:test";
import { appEditingLockedError } from "./app-editing-locked.ts";
import { appsGuideText } from "./app-builder-names.ts";

test("editing locked refuses changes and unlocked does not", () => {
  assert.equal(appEditingLockedError({ editingLocked: false }), null);
  assert.deepEqual(appEditingLockedError({ editingLocked: true }), {
    error: "Editing is locked on this app.",
  });
});

test("the apps guide names the editing lock refusal", () => {
  assert.match(appsGuideText(), /editingLocked/);
  assert.match(appsGuideText(), /refuse/);
});
