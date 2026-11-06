import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRequestUrl } from "./request-url.ts";

test("allows https and localhost http URLs", () => {
  assert.equal(parseRequestUrl("https://api.example.com/items"), "https://api.example.com/items");
  assert.equal(parseRequestUrl("http://localhost:8787/items"), "http://localhost:8787/items");
  assert.equal(parseRequestUrl("http://127.0.0.1/items"), "http://127.0.0.1/items");
});

test("rejects plain http hosts and credentials", () => {
  assert.equal(parseRequestUrl("http://example.com/items"), null);
  assert.equal(parseRequestUrl("https://user:secret@example.com/items"), null);
  assert.equal(parseRequestUrl("not-a-url"), null);
});
