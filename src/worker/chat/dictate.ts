import { Buffer } from "node:buffer";

/** Speech-to-text stays on Workers AI. The chat provider in Settings is not used. */
const WHISPER_MODEL = "@cf/openai/whisper-large-v3-turbo";
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

export function whisperTranscript(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const record = result as Record<string, unknown>;
  if (typeof record.text === "string" && record.text.trim()) return record.text.trim();

  const info = record.transcription_info;
  if (info && typeof info === "object") {
    const text = (info as { text?: unknown }).text;
    if (typeof text === "string" && text.trim()) return text.trim();
  }

  if (!Array.isArray(record.segments)) return "";
  return record.segments
    .map((segment) => {
      if (!segment || typeof segment !== "object") return "";
      const text = (segment as { text?: unknown }).text;
      return typeof text === "string" ? text.trim() : "";
    })
    .filter(Boolean)
    .join(" ")
    .trim();
}

export async function transcribeAudio(env: Env, audio: Uint8Array): Promise<string> {
  if (audio.byteLength < 1) {
    throw new Error("The recording was empty.");
  }
  if (audio.byteLength > MAX_AUDIO_BYTES) {
    throw new Error("Keep a dictation under 8 MB.");
  }

  let result: unknown;
  try {
    // Silence after the mic stops makes Whisper say the phrase again when it
    // conditions on the words it already wrote. VAD drops that tail.
    result = await env.AI.run(WHISPER_MODEL, {
      audio: Buffer.from(audio).toString("base64"),
      task: "transcribe",
      vad_filter: true,
      condition_on_previous_text: false,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Workers AI did not transcribe the recording.";
    throw new Error(detail);
  }

  return collapseDoubledTranscript(whisperTranscript(result));
}

/**
 * A doubled recording comes back as the same phrase twice.
 * A short repeat such as "bye bye" stays.
 */
export function collapseDoubledTranscript(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  const words = trimmed.split(" ").filter(Boolean);
  if (words.length < 6 || words.length % 2 !== 0) return trimmed;
  const half = words.length / 2;
  const first = words.slice(0, half).join(" ");
  const second = words.slice(half).join(" ");
  if (first.toLowerCase() === second.toLowerCase()) return first;
  return trimmed;
}
