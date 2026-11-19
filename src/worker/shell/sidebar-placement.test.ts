import assert from "node:assert/strict";
import test from "node:test";
import {
  applySidebarPlacement,
  EMPTY_SIDEBAR_PLACEMENT,
  normalizeSidebarFolder,
  placementFromRow,
} from "./sidebar-placement.ts";

test("a folder name is trimmed and capped", () => {
  assert.deepEqual(normalizeSidebarFolder("  Ops  "), { folder: "Ops" });
  assert.deepEqual(normalizeSidebarFolder(null), { folder: "" });
  assert.match((normalizeSidebarFolder("x".repeat(41)) as { error: string }).error, /40/);
});

test("starring clears the folder, and a folder clears the star", () => {
  assert.deepEqual(
    applySidebarPlacement({ folder: "Ops", starred: false }, { starred: true }),
    { folder: "", starred: true },
  );
  assert.deepEqual(
    applySidebarPlacement({ folder: "", starred: true }, { folder: "Ops" }),
    { folder: "Ops", starred: false },
  );
  assert.deepEqual(
    applySidebarPlacement({ folder: "Ops", starred: false }, { folder: "" }),
    { folder: "", starred: false },
  );
  assert.deepEqual(applySidebarPlacement(EMPTY_SIDEBAR_PLACEMENT, {}), EMPTY_SIDEBAR_PLACEMENT);
});

test("placement reads the row defaults", () => {
  assert.deepEqual(placementFromRow({}), EMPTY_SIDEBAR_PLACEMENT);
  assert.deepEqual(placementFromRow({ folder: " Ops ", starred: 1 }), { folder: "Ops", starred: true });
});
