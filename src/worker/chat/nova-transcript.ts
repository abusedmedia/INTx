export type NovaTranscriptChunk = {
  text: string;
  /** Settled for this audio span. Append once. */
  isFinal: boolean;
  /** Speaker paused. The words usually already arrived as is_final. */
  speechFinal: boolean;
  start: number | null;
};

export type LiveDictationBuffers = {
  finalized: string;
  interim: string;
  lastChunk: string;
  lastStart: number | null;
};

export function emptyLiveDictation(): LiveDictationBuffers {
  return { finalized: "", interim: "", lastChunk: "", lastStart: null };
}

/** Reads Deepgram Results payloads from Nova-3 WebSocket messages. */
export function novaTranscriptChunk(payload: unknown): NovaTranscriptChunk | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  if (record.type !== undefined && record.type !== "Results") return null;

  const channel = record.channel;
  if (!channel || typeof channel !== "object") return null;
  const alternatives = (channel as { alternatives?: unknown }).alternatives;
  if (!Array.isArray(alternatives) || alternatives.length < 1) return null;
  const first = alternatives[0];
  if (!first || typeof first !== "object") return null;
  const transcript = (first as { transcript?: unknown }).transcript;
  if (typeof transcript !== "string") return null;
  const text = transcript.trim();
  if (!text) return null;

  return {
    text,
    isFinal: record.is_final === true,
    speechFinal: record.speech_final === true,
    start: typeof record.start === "number" && Number.isFinite(record.start) ? record.start : null,
  };
}

/**
 * Nova sends the same words twice: once as is_final, and again when the pause
 * sets speech_final. Commit is_final once. A pause that only repeats those words
 * stays out of the draft.
 */
export function applyNovaTranscript(
  buffers: LiveDictationBuffers,
  chunk: NovaTranscriptChunk,
): LiveDictationBuffers {
  if (!chunk.isFinal) {
    if (chunk.speechFinal && repeatsCommitted(buffers, chunk.text)) {
      return { ...buffers, interim: "" };
    }
    return { ...buffers, interim: chunk.text };
  }

  const sameSpan =
    chunk.start !== null && buffers.lastStart !== null && chunk.start === buffers.lastStart && buffers.lastChunk.length > 0;
  const spanUnknown = chunk.start === null || buffers.lastStart === null;
  const sameWords = samePhrase(buffers.lastChunk, chunk.text);
  if (sameSpan && sameWords) return { ...buffers, interim: "" };
  if (sameWords && spanUnknown && buffers.lastChunk) return { ...buffers, interim: "" };

  const grew =
    buffers.lastChunk.length > 0 && phraseKey(chunk.text).startsWith(`${phraseKey(buffers.lastChunk)} `);
  if (buffers.lastChunk && grew && (sameSpan || spanUnknown)) {
    return {
      finalized: replaceTail(buffers.finalized, buffers.lastChunk, chunk.text),
      interim: "",
      lastChunk: chunk.text,
      lastStart: chunk.start ?? buffers.lastStart,
    };
  }
  if (sameSpan) {
    return {
      finalized: replaceTail(buffers.finalized, buffers.lastChunk, chunk.text),
      interim: "",
      lastChunk: chunk.text,
      lastStart: chunk.start,
    };
  }

  return {
    finalized: joinDictationDraft("", buffers.finalized, chunk.text),
    interim: "",
    lastChunk: chunk.text,
    lastStart: chunk.start,
  };
}

function repeatsCommitted(buffers: LiveDictationBuffers, text: string): boolean {
  if (samePhrase(buffers.lastChunk, text) || samePhrase(buffers.finalized, text)) return true;
  const key = phraseKey(text);
  const finalized = phraseKey(buffers.finalized);
  return key.length > 0 && finalized.endsWith(` ${key}`);
}

function samePhrase(left: string, right: string): boolean {
  const a = phraseKey(left);
  const b = phraseKey(right);
  return a.length > 0 && a === b;
}

function phraseKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function replaceTail(finalized: string, lastChunk: string, next: string): string {
  const trimmed = finalized.trim();
  if (trimmed === lastChunk) return next;
  if (trimmed.endsWith(lastChunk)) {
    const head = trimmed.slice(0, trimmed.length - lastChunk.length).trimEnd();
    return head ? `${head} ${next}` : next;
  }
  return joinDictationDraft("", trimmed, next);
}

export function joinDictationDraft(base: string, finalized: string, interim: string): string {
  const parts = [base.trim(), finalized.trim(), interim.trim()].filter(Boolean);
  return parts.join(" ");
}
