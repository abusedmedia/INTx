import assert from "node:assert/strict";
import test from "node:test";
import { clipboardImage, clipboardImages, MAX_PASTE_IMAGE_BYTES, pasteImageError } from "./paste-image.ts";

test("reads the first image from the clipboard file list", () => {
  const note = new File(["hi"], "note.txt", { type: "text/plain" });
  const image = new File([Uint8Array.of(1, 2, 3)], "shot.png", { type: "image/png" });
  assert.equal(clipboardImage({ files: [note, image] }), image);
});

test("reads an image from clipboard items when the file list is empty", () => {
  const image = new File([Uint8Array.of(1)], "shot.png", { type: "image/png" });
  const found = clipboardImage({
    files: [],
    items: [
      { kind: "string", type: "text/plain" },
      { kind: "file", type: "image/png", getAsFile: () => image },
    ],
  });
  assert.equal(found, image);
});

test("reads every image from one paste", () => {
  const note = new File(["hi"], "note.txt", { type: "text/plain" });
  const first = new File([Uint8Array.of(1)], "a.png", { type: "image/png" });
  const second = new File([Uint8Array.of(2)], "b.webp", { type: "image/webp" });
  assert.deepEqual(clipboardImages({ files: [note, first, second] }), [first, second]);
});

test("ignores a text paste", () => {
  assert.equal(clipboardImage(null), null);
  assert.deepEqual(clipboardImages(null), []);
  assert.equal(clipboardImage({ items: [{ kind: "string", type: "text/plain" }] }), null);
});

test("accepts a png, jpeg, gif, or webp under 8 MB", () => {
  assert.equal(pasteImageError({ type: "image/png", size: 1 }), null);
  assert.equal(pasteImageError({ type: "image/jpeg", size: 32 }), null);
  assert.equal(pasteImageError({ type: "image/gif", size: 32 }), null);
  assert.equal(pasteImageError({ type: "image/webp", size: MAX_PASTE_IMAGE_BYTES }), null);
});

test("rejects an empty, oversized, or unsupported image", () => {
  assert.equal(pasteImageError({ type: "image/png", size: 0 }), "The image was empty.");
  assert.equal(
    pasteImageError({ type: "image/png", size: MAX_PASTE_IMAGE_BYTES + 1 }),
    "Keep a pasted image under 8 MB.",
  );
  assert.equal(
    pasteImageError({ type: "image/heic", size: 12 }),
    "Paste a PNG, JPEG, GIF, or WebP image.",
  );
});
