import assert from "node:assert/strict";
import test from "node:test";
import {
  companionErrorUrl,
  companionRedirectError,
  companionStateError,
  companionSuccessUrl,
  readCompanionLogin,
} from "./companion.ts";

test("loopback http redirects are accepted", () => {
  assert.equal(companionRedirectError("http://127.0.0.1:4321/callback"), null);
  assert.equal(companionRedirectError("http://localhost:9876/"), null);
  assert.equal(companionRedirectError("http://[::1]:8080/done"), null);
});

test("the intx custom scheme is accepted", () => {
  assert.equal(companionRedirectError("intx://auth/callback"), null);
  assert.equal(companionRedirectError("intx://callback"), null);
});

test("remote and dangerous redirects are refused", () => {
  assert.equal(companionRedirectError("https://evil.example/cb"), "Choose a companion redirect.");
  assert.equal(companionRedirectError("http://example.com/cb"), "Choose a companion redirect.");
  assert.equal(companionRedirectError("javascript:alert(1)"), "Choose a companion redirect.");
  assert.equal(companionRedirectError("intx://other/path"), "Choose a companion redirect.");
  assert.equal(companionRedirectError("intx://evil.example/cb"), "Choose a companion redirect.");
  assert.equal(companionRedirectError(""), "Choose a companion redirect.");
});

test("companion state must be a short token", () => {
  assert.equal(companionStateError("abcdefgh"), null);
  assert.equal(companionStateError("short"), "Send a companion state.");
  assert.equal(companionStateError("bad state!"), "Send a companion state.");
});

test("login query needs both redirect_uri and state", () => {
  assert.equal(readCompanionLogin(new URL("https://intx.example/auth/login")), null);
  assert.deepEqual(
    readCompanionLogin(new URL("https://intx.example/auth/login?redirect_uri=http://127.0.0.1:9/c")),
    { error: "Send redirect_uri and state." },
  );
  assert.deepEqual(
    readCompanionLogin(
      new URL(
        "https://intx.example/auth/login?redirect_uri=http://127.0.0.1:9/c&state=abcdefgh",
      ),
    ),
    { redirectUri: "http://127.0.0.1:9/c", state: "abcdefgh" },
  );
});

test("success and error URLs carry the session or error with state", () => {
  assert.equal(
    companionSuccessUrl("http://127.0.0.1:9/c", "session-token-value-here", "abcdefgh"),
    "http://127.0.0.1:9/c?session=session-token-value-here&state=abcdefgh",
  );
  assert.equal(
    companionErrorUrl("intx://auth/callback", "abcdefgh", "denied"),
    "intx://auth/callback?error=denied&state=abcdefgh",
  );
});
