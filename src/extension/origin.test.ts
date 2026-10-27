import assert from "node:assert/strict";
import test from "node:test";
import { cookieMatchesHost, deploymentOrigin } from "./origin.ts";

test("a deployment origin is https, or http on localhost", () => {
  assert.equal(deploymentOrigin("https://intx.example.workers.dev/agents"), "https://intx.example.workers.dev");
  assert.equal(deploymentOrigin(" http://localhost:5173 "), "http://localhost:5173");
  assert.equal(deploymentOrigin("http://127.0.0.1:8787"), "http://127.0.0.1:8787");
  assert.equal(deploymentOrigin("http://example.com"), null);
  assert.equal(deploymentOrigin("https://user:secret@example.com"), null);
  assert.equal(deploymentOrigin("not a url"), null);
});

test("a session cookie matches the deployment host", () => {
  assert.equal(cookieMatchesHost("intx.example.workers.dev", "https://intx.example.workers.dev"), true);
  assert.equal(cookieMatchesHost(".workers.dev", "https://intx.example.workers.dev"), true);
  assert.equal(cookieMatchesHost("localhost", "http://localhost:5173"), true);
  assert.equal(cookieMatchesHost("other.example", "https://intx.example.workers.dev"), false);
});
