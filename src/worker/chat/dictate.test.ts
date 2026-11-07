import assert from "node:assert/strict";
import test from "node:test";
import { collapseDoubledTranscript, whisperTranscript } from "./dictate.ts";

test("reads the Whisper text field", () => {
  assert.equal(whisperTranscript({ text: " hello " }), "hello");
});

test("reads text nested under transcription info", () => {
  assert.equal(whisperTranscript({ transcription_info: { text: "now" } }), "now");
});

test("drops a phrase that the recording returned twice", () => {
  assert.equal(
    collapseDoubledTranscript("open the settings page open the settings page"),
    "open the settings page",
  );
  assert.equal(collapseDoubledTranscript("bye bye"), "bye bye");
  assert.equal(collapseDoubledTranscript("one two three"), "one two three");
});

test("joins segment text when the top-level text is missing", () => {
  assert.equal(
    whisperTranscript({ segments: [{ text: "what" }, { text: "time" }] }),
    "what time",
  );
});
