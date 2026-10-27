import assert from "node:assert/strict";
import test from "node:test";
import { isAdminEmail, parseAdminEmails } from "./admins.ts";

test("parses a comma-separated admin list", () => {
  assert.deepEqual(parseAdminEmails(" A@Example.com, b@example.com "), [
    "a@example.com",
    "b@example.com",
  ]);
});

test("ignores blanks and duplicates", () => {
  assert.deepEqual(parseAdminEmails("a@example.com,,a@example.com"), ["a@example.com"]);
  assert.deepEqual(parseAdminEmails(""), []);
  assert.deepEqual(parseAdminEmails(undefined), []);
});

test("matches the signed-in Google email", () => {
  assert.equal(isAdminEmail("a@example.com", "A@example.com"), true);
  assert.equal(isAdminEmail("a@example.com", "other@example.com"), false);
  assert.equal(isAdminEmail(undefined, "a@example.com"), false);
});
