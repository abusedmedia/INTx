export type NovaTranscriptChunk = {
  text: string;
  /** Locked for this audio span; append and clear the interim buffer. */
  isFinal: boolean;
};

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
    isFinal: record.is_final === true || record.speech_final === true,
  };
}

export function joinDictationDraft(base: string, finalized: string, interim: string): string {
  const parts = [base.trim(), finalized.trim(), interim.trim()].filter(Boolean);
  return parts.join(" ");
}
