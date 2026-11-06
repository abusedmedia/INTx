const LIVE_DICTATION_KEY = "live_dictation";

export const NOVA_STREAM_MODEL = "@cf/deepgram/nova-3";
export const NOVA_SAMPLE_RATE = "16000";

export {
  joinDictationDraft,
  novaTranscriptChunk,
  type NovaTranscriptChunk,
} from "./nova-transcript.ts";

export async function readLiveDictation(env: Env): Promise<boolean> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?")
    .bind(LIVE_DICTATION_KEY)
    .first<{ value: string }>();
  return row?.value === "1";
}

export async function writeLiveDictation(env: Env, enabled: boolean): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(LIVE_DICTATION_KEY, enabled ? "1" : "0", now)
    .run();
}

/** Open a Workers AI WebSocket that streams Nova-3 interim transcripts. */
export async function openNovaDictationSocket(env: Env): Promise<Response> {
  // WebSocket mode streams PCM on the socket; HTTP `audio` is not sent up front.
  const inputs = {
    encoding: "linear16",
    sample_rate: NOVA_SAMPLE_RATE,
    interim_results: true,
    punctuate: true,
    smart_format: true,
  } as unknown as Ai_Cf_Deepgram_Nova_3_Input;
  return env.AI.run(NOVA_STREAM_MODEL, inputs, { websocket: true });
}
