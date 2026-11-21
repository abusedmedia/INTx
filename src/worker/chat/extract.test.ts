import assert from "node:assert/strict";
import test from "node:test";
import {
  bodyFromConversion,
  isExtractableDocumentFile,
  MAX_EXTRACT_BYTES,
} from "./extract.ts";

test("recognizes PDF, image, and Office files for conversion", () => {
  assert.equal(isExtractableDocumentFile({ name: "a.pdf", type: "application/pdf" }), true);
  assert.equal(isExtractableDocumentFile({ name: "a.PNG", type: "" }), true);
  assert.equal(isExtractableDocumentFile({ name: "a.docx", type: "" }), true);
  assert.equal(isExtractableDocumentFile({ name: "a.html", type: "text/html" }), true);
  assert.equal(isExtractableDocumentFile({ name: "a.txt", type: "text/plain" }), false);
  assert.equal(isExtractableDocumentFile({ name: "a.json", type: "application/json" }), false);
});

test("reads text from a successful conversion", () => {
  assert.equal(
    bodyFromConversion({
      id: "1",
      name: "a.pdf",
      mimeType: "application/pdf",
      format: "text",
      tokens: 3,
      data: "  hello world  ",
    }),
    "hello world",
  );
});

test("surfaces a conversion error", () => {
  assert.throws(
    () =>
      bodyFromConversion({
        id: "1",
        name: "a.pdf",
        mimeType: "application/pdf",
        format: "error",
        error: "unsupported",
      }),
    /unsupported/,
  );
  assert.throws(
    () =>
      bodyFromConversion({
        id: "1",
        name: "a.pdf",
        mimeType: "application/pdf",
        format: "text",
        tokens: 0,
        data: "   ",
      }),
    /no text/,
  );
});

test("keeps the extract size cap at 8 MB", () => {
  assert.equal(MAX_EXTRACT_BYTES, 8 * 1024 * 1024);
});
