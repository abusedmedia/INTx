const TARGET_RATE = 16_000;

/** Downmix and resample Float32 audio to little-endian Int16 PCM at 16 kHz. */
export function floatToLinear16(input: Float32Array, inputRate: number): ArrayBuffer {
  const ratio = inputRate / TARGET_RATE;
  const outCount = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outCount);
  for (let i = 0; i < outCount; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let n = 0;
    for (let j = start; j < end; j++) {
      sum += input[j] ?? 0;
      n++;
    }
    const sample = n > 0 ? sum / n : (input[start] ?? 0);
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out.buffer;
}

export type LivePcmSession = {
  stop: () => void;
};

/**
 * Capture mic PCM and call `onFrame` with linear16 chunks suitable for Nova-3.
 * Uses ScriptProcessor for broad browser support.
 */
export function startLivePcm(
  stream: MediaStream,
  onFrame: (pcm: ArrayBuffer) => void,
): LivePcmSession {
  const audioContext = new AudioContext();
  const source = audioContext.createMediaStreamSource(stream);
  const processor = audioContext.createScriptProcessor(4096, 1, 1);
  const silence = audioContext.createGain();
  silence.gain.value = 0;
  processor.onaudioprocess = (event) => {
    const input = event.inputBuffer.getChannelData(0);
    onFrame(floatToLinear16(input, audioContext.sampleRate));
  };
  source.connect(processor);
  processor.connect(silence);
  silence.connect(audioContext.destination);
  return {
    stop: () => {
      processor.disconnect();
      source.disconnect();
      silence.disconnect();
      void audioContext.close();
    },
  };
}

export function dictateStreamUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/api/dictate/stream`;
}
