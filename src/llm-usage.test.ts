import assert from "node:assert/strict";
import test from "node:test";
import {
  costUsdFromUsage,
  normalizePerMillion,
  parseLlmUsage,
  sumCostUsd,
  sumUsage,
} from "./llm-usage.ts";

test("parses OpenAI and Anthropic usage shapes", () => {
  assert.deepEqual(parseLlmUsage({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }), {
    promptTokens: 10,
    completionTokens: 5,
    totalTokens: 15,
  });
  assert.deepEqual(parseLlmUsage({ input_tokens: 3, output_tokens: 7 }), {
    promptTokens: 3,
    completionTokens: 7,
    totalTokens: 10,
  });
  assert.deepEqual(
    parseLlmUsage({ promptTokens: 12, completionTokens: 5, totalTokens: 17 }),
    { promptTokens: 12, completionTokens: 5, totalTokens: 17 },
  );
  assert.equal(parseLlmUsage({ prompt_tokens: 1 }), undefined);
  assert.equal(parseLlmUsage(null), undefined);
});

test("normalizes USD per million rates", () => {
  assert.deepEqual(normalizePerMillion(""), { ok: true, value: null });
  assert.deepEqual(normalizePerMillion(0.15), { ok: true, value: 0.15 });
  assert.equal(normalizePerMillion(-1).ok, false);
  assert.equal(normalizePerMillion("nope").ok, false);
});

test("sums usage and cost across turns", () => {
  assert.deepEqual(
    sumUsage([
      { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      undefined,
      { promptTokens: 2, completionTokens: 3, totalTokens: 5 },
    ]),
    { promptTokens: 12, completionTokens: 8, totalTokens: 20 },
  );
  assert.equal(sumUsage([]), null);
  assert.equal(sumCostUsd([0.01, null, 0.02]), 0.03);
  assert.equal(sumCostUsd([null, undefined]), null);
  assert.equal(
    costUsdFromUsage(
      { promptTokens: 500_000, completionTokens: 500_000, totalTokens: 1_000_000 },
      { inputPerMillion: 2, outputPerMillion: 4 },
    ),
    3,
  );
});
