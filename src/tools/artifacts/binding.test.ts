import assert from "node:assert/strict";
import test from "node:test";
import { artifactsBinding, artifactsEnabled } from "./binding.ts";

test("artifacts stays off without an ARTIFACTS binding", () => {
  assert.equal(artifactsBinding({}), undefined);
  assert.equal(artifactsEnabled({}), false);
});

test("artifacts is on when ARTIFACTS.create and get are present", () => {
  const env = { ARTIFACTS: { create() {}, get() {} } };
  assert.equal(artifactsEnabled(env), true);
  assert.equal(artifactsBinding(env), env.ARTIFACTS);
});
