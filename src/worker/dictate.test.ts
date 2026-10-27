import assert from "node:assert/strict";
import test from "node:test";
import { whisperTranscript } from "./dictate.ts";

test("reads the Whisper text field", () => {
  assert.equal(whisperTranscript({ text: " hello " }), "hello");
});

test("reads text nested under transcription info", () => {
  assert.equal(whisperTranscript({ transcription_info: { text: "now" } }), "now");
});

test("joins segment text when the top-level text is missing", () => {
  assert.equal(
    whisperTranscript({ segments: [{ text: "what" }, { text: "time" }] }),
    "what time",
  );
});
