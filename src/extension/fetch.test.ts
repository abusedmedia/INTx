import assert from "node:assert/strict";
import test from "node:test";
import { proxyUrl } from "./fetch.ts";

const origin = "https://intx.example.workers.dev";

test("api and auth paths go to the deployment", () => {
  assert.equal(proxyUrl(origin, "/api/session"), `${origin}/api/session`);
  assert.equal(proxyUrl(origin, "/auth/logout"), `${origin}/auth/logout`);
  assert.equal(proxyUrl(origin, `${origin}/api/agents`), `${origin}/api/agents`);
});

test("other paths stay on the extension page", () => {
  assert.equal(proxyUrl(origin, "/panel.html"), null);
  assert.equal(proxyUrl(origin, "https://example.com/api/session"), null);
  assert.equal(proxyUrl(origin, "agents"), null);
});
