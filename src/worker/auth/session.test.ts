import assert from "node:assert/strict";
import test from "node:test";
import { readSessionId } from "../../session.ts";

const token = "aaaaaaaaaaaaaaaaaaaa";

test("a browser session cookie is the session", () => {
  assert.equal(readSessionId("cookie-value", token), "cookie-value");
  assert.equal(readSessionId("cookie-value", undefined), "cookie-value");
});

test("the extension header is the session when the cookie is absent", () => {
  assert.equal(readSessionId(undefined, token), token);
  assert.equal(readSessionId(undefined, ` ${token} `), token);
});

test("a malformed extension header is ignored", () => {
  assert.equal(readSessionId(undefined, undefined), null);
  assert.equal(readSessionId(undefined, ""), null);
  assert.equal(readSessionId(undefined, "short"), null);
  assert.equal(readSessionId(undefined, `${token}; other=1`), null);
});
