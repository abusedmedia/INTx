import assert from "node:assert/strict";
import test from "node:test";
import { parseConnectorUrl } from "./connector-url.ts";

test("allows the built-in fixture and https URLs", () => {
  assert.equal(parseConnectorUrl("intx://fixture"), "intx://fixture");
  assert.equal(
    parseConnectorUrl("https://api.example.com/items"),
    "https://api.example.com/items",
  );
});

test("allows http only on localhost", () => {
  assert.equal(
    parseConnectorUrl("http://localhost:8787/items"),
    "http://localhost:8787/items",
  );
  assert.equal(parseConnectorUrl("http://example.com/items"), null);
});

test("rejects credentials in the URL", () => {
  assert.equal(parseConnectorUrl("https://user:secret@example.com/items"), null);
});
