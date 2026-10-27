import assert from "node:assert/strict";
import test from "node:test";
import { outboundUrlError } from "./outbound-url.ts";

test("a written tool may call http and https", () => {
  assert.equal(outboundUrlError("https://api.example.com/items?q=1"), null);
  assert.equal(outboundUrlError("http://localhost:8787/items"), null);
  assert.equal(outboundUrlError("ftp://example.com/file"), "The tool can only call an http or https URL.");
  assert.equal(outboundUrlError("not a url"), "The tool can only call an http or https URL.");
  assert.equal(
    outboundUrlError("https://user:secret@api.example.com/items"),
    "The tool URL cannot include a credential.",
  );
});
