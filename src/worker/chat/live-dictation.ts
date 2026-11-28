export const NOVA_STREAM_MODEL = "@cf/deepgram/nova-3";
export const NOVA_SAMPLE_RATE = "16000";

export {
  joinDictationDraft,
  novaTranscriptChunk,
  type NovaTranscriptChunk,
} from "./nova-transcript.ts";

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
