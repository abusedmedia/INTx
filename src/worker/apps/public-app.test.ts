import assert from "node:assert/strict";
import test from "node:test";
import { isPublicAppPath, nextPublicId, normalizePublicId, publicIdFromPath } from "./public-app.ts";

const ID = "550e8400-e29b-41d4-a716-446655440000";

test("a public id is a lowercase uuid", () => {
  assert.equal(normalizePublicId(ID), ID);
  assert.equal(normalizePublicId(ID.toUpperCase()), ID);
  assert.equal(normalizePublicId(` ${ID} `), ID);
  assert.equal(normalizePublicId("app-1"), null);
  assert.equal(normalizePublicId(""), null);
});

test("the public path is /pub/ and that id", () => {
  assert.equal(isPublicAppPath("/pub"), true);
  assert.equal(isPublicAppPath(`/pub/${ID}`), true);
  assert.equal(isPublicAppPath("/apps"), false);
  assert.equal(isPublicAppPath("/public"), false);
  assert.equal(publicIdFromPath(`/pub/${ID}`), ID);
  assert.equal(publicIdFromPath(`/pub/${ID.toUpperCase()}`), ID);
  assert.equal(publicIdFromPath("/pub/app-1"), null);
  assert.equal(publicIdFromPath(`/pub/${ID}/extra`), null);
  assert.equal(publicIdFromPath("/pub"), null);
});

test("unpublishing clears the id and publishing again creates a new one", () => {
  const created = "6ba7b810-9dad-11d1-80b4-00c04fd430c8".replace("11d1", "41d4");
  const next = "6ba7b811-9dad-41d4-a716-00c04fd430c8";
  let calls = 0;
  const create = () => {
    calls += 1;
    return calls === 1 ? created : next;
  };
  assert.equal(nextPublicId(null, false, create), null);
  assert.equal(calls, 0);
  assert.equal(nextPublicId(null, true, create), created);
  assert.equal(nextPublicId(created, true, create), created);
  assert.equal(calls, 1);
  assert.equal(nextPublicId(created, false, create), null);
  assert.equal(nextPublicId(null, true, create), next);
  assert.equal(nextPublicId("not-an-id", true, create), next);
});
