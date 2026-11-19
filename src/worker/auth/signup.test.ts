import assert from "node:assert/strict";
import test from "node:test";
import { signupAllowed } from "./signup.ts";

test("signup needs ALLOW_SIGNUP true", () => {
  assert.equal(signupAllowed("true"), true);
  assert.equal(signupAllowed("false"), false);
  assert.equal(signupAllowed("1"), false);
  assert.equal(signupAllowed(""), false);
  assert.equal(signupAllowed(undefined), false);
});
