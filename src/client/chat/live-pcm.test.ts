import assert from "node:assert/strict";
import test from "node:test";
import { floatToLinear16 } from "./live-pcm.ts";

test("resamples float audio to 16-bit PCM", () => {
  const input = new Float32Array(1600);
  for (let i = 0; i < input.length; i++) input[i] = i % 2 === 0 ? 0.5 : -0.5;
  const buffer = floatToLinear16(input, 16_000);
  const view = new Int16Array(buffer);
  assert.equal(view.length, 1600);
  assert.ok(view[0]! > 0);
  assert.ok(view[1]! < 0);
});

test("downsamples a higher rate to 16 kHz", () => {
  const input = new Float32Array(48_000);
  input.fill(0.25);
  const view = new Int16Array(floatToLinear16(input, 48_000));
  assert.equal(view.length, 16_000);
});
