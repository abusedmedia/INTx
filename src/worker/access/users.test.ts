import assert from "node:assert/strict";
import test from "node:test";
import { mayChangeListedUser, mayDeleteListedUser } from "./users.ts";

const env = { ADMIN_EMAILS: "owner@example.com,other@example.com" } as Env;

test("a super admin is changed only by that account", () => {
  assert.equal(mayChangeListedUser(env, "actor-1", "target-1", "member@example.com"), true);
  assert.equal(mayChangeListedUser(env, "owner-1", "owner-1", "owner@example.com"), true);
  assert.equal(mayChangeListedUser(env, "actor-1", "owner-1", "owner@example.com"), false);
  assert.equal(mayChangeListedUser(env, "owner-1", "other-1", "other@example.com"), false);
});

test("a super admin is not removed from the user list", () => {
  assert.equal(mayDeleteListedUser(env, "member@example.com"), true);
  assert.equal(mayDeleteListedUser(env, "owner@example.com"), false);
});