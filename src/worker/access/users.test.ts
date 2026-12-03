import assert from "node:assert/strict";
import test from "node:test";
import { listedUserInput, normalizeEmail, signInDecision } from "./users.ts";

test("normalizes a Google email", () => {
  assert.equal(normalizeEmail(" A@Example.com "), "a@example.com");
  assert.equal(normalizeEmail("not-an-email"), null);
});

test("a listed address or an admin may sign in", () => {
  assert.equal(signInDecision(true, false), "listed");
  assert.equal(signInDecision(false, true), "admin");
  assert.equal(signInDecision(false, false), "refused");
});

test("adding a user needs a name, an email, and a group", () => {
  assert.deepEqual(listedUserInput({ name: " Ada ", email: "A@Example.com", groupIds: ["g1"] }), {
    name: "Ada",
    email: "a@example.com",
    groupIds: ["g1"],
  });
  assert.deepEqual(listedUserInput({ name: " ", email: "a@example.com", groupIds: ["g1"] }), {
    error: "Enter the person's name.",
  });
  assert.deepEqual(listedUserInput({ name: "Ada", email: "nope", groupIds: ["g1"] }), {
    error: "Enter the person's Google email.",
  });
  assert.deepEqual(listedUserInput({ name: "Ada", email: "a@example.com", groupIds: [] }), {
    error: "Choose at least one group.",
  });
});
