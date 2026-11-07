import assert from "node:assert/strict";
import test from "node:test";
import { applyNovaTranscript, emptyLiveDictation, joinDictationDraft, novaTranscriptChunk } from "./nova-transcript.ts";

test("reads an interim Nova Results transcript", () => {
  assert.deepEqual(
    novaTranscriptChunk({
      type: "Results",
      is_final: false,
      start: 0,
      channel: { alternatives: [{ transcript: " hello there " }] },
    }),
    { text: "hello there", isFinal: false, speechFinal: false, start: 0 },
  );
});

test("a pause is not a second copy of the settled words", () => {
  assert.deepEqual(
    novaTranscriptChunk({
      type: "Results",
      is_final: true,
      speech_final: false,
      start: 1.5,
      channel: { alternatives: [{ transcript: "done" }] },
    }),
    { text: "done", isFinal: true, speechFinal: false, start: 1.5 },
  );
  assert.deepEqual(
    novaTranscriptChunk({
      speech_final: true,
      is_final: false,
      channel: { alternatives: [{ transcript: "pause" }] },
    }),
    { text: "pause", isFinal: false, speechFinal: true, start: null },
  );
});

test("keeps one copy when Nova sends the phrase and then the pause", () => {
  const settled = novaTranscriptChunk({
    type: "Results",
    is_final: true,
    speech_final: false,
    start: 0,
    channel: { alternatives: [{ transcript: "hello there" }] },
  });
  const pause = novaTranscriptChunk({
    type: "Results",
    is_final: false,
    speech_final: true,
    start: 0,
    channel: { alternatives: [{ transcript: "Hello there." }] },
  });
  assert.ok(settled && pause);
  const afterSettled = applyNovaTranscript(emptyLiveDictation(), settled);
  const afterPause = applyNovaTranscript(afterSettled, pause);
  assert.equal(afterPause.finalized, "hello there");
  assert.equal(afterPause.interim, "");
  assert.equal(joinDictationDraft("", afterPause.finalized, afterPause.interim), "hello there");
});

test("commits a pause preview once when the settled result repeats it", () => {
  const preview = novaTranscriptChunk({
    is_final: false,
    speech_final: true,
    start: 0,
    channel: { alternatives: [{ transcript: "hello there" }] },
  });
  const settled = novaTranscriptChunk({
    is_final: true,
    speech_final: true,
    start: 0,
    channel: { alternatives: [{ transcript: "hello there" }] },
  });
  assert.ok(preview && settled);
  const afterPreview = applyNovaTranscript(emptyLiveDictation(), preview);
  assert.equal(afterPreview.finalized, "");
  assert.equal(afterPreview.interim, "hello there");
  const afterSettled = applyNovaTranscript(afterPreview, settled);
  assert.equal(afterSettled.finalized, "hello there");
  assert.equal(afterSettled.interim, "");
});

test("keeps a sentence the speaker says again later", () => {
  const first = novaTranscriptChunk({
    is_final: true,
    start: 0,
    channel: { alternatives: [{ transcript: "hello there" }] },
  });
  const again = novaTranscriptChunk({
    is_final: true,
    speech_final: true,
    start: 4,
    channel: { alternatives: [{ transcript: "hello there" }] },
  });
  assert.ok(first && again);
  const buffers = applyNovaTranscript(applyNovaTranscript(emptyLiveDictation(), first), again);
  assert.equal(buffers.finalized, "hello there hello there");
});

test("concatenates distinct final segments", () => {
  const first = novaTranscriptChunk({
    is_final: true,
    speech_final: false,
    start: 0,
    channel: { alternatives: [{ transcript: "yeah so my number is two two" }] },
  });
  const second = novaTranscriptChunk({
    is_final: true,
    speech_final: true,
    start: 3.26,
    channel: { alternatives: [{ transcript: "three three" }] },
  });
  assert.ok(first && second);
  const buffers = applyNovaTranscript(applyNovaTranscript(emptyLiveDictation(), first), second);
  assert.equal(buffers.finalized, "yeah so my number is two two three three");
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
