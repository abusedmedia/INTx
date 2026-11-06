import assert from "node:assert/strict";
import test from "node:test";
import { joinDictationDraft, novaTranscriptChunk } from "./nova-transcript.ts";

test("reads an interim Nova Results transcript", () => {
  assert.deepEqual(
    novaTranscriptChunk({
      type: "Results",
      is_final: false,
      channel: { alternatives: [{ transcript: " hello there " }] },
    }),
    { text: "hello there", isFinal: false },
  );
});

test("marks a final or speech_final result", () => {
  assert.deepEqual(
    novaTranscriptChunk({
      type: "Results",
      is_final: true,
      channel: { alternatives: [{ transcript: "done" }] },
    }),
    { text: "done", isFinal: true },
  );
  assert.deepEqual(
    novaTranscriptChunk({
      speech_final: true,
      channel: { alternatives: [{ transcript: "pause" }] },
    }),
    { text: "pause", isFinal: true },
  );
});

test("ignores empty transcripts and non-Results messages", () => {
  assert.equal(novaTranscriptChunk({ type: "Metadata" }), null);
  assert.equal(
    novaTranscriptChunk({
      type: "Results",
      channel: { alternatives: [{ transcript: "  " }] },
    }),
    null,
  );
});

test("joins base draft with finalized and interim live text", () => {
  assert.equal(joinDictationDraft("note", "one two", "three"), "note one two three");
  assert.equal(joinDictationDraft("", "hello", ""), "hello");
  assert.equal(joinDictationDraft("  ", "", "  "), "");
});
