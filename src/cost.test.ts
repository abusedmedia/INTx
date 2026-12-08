import assert from "node:assert/strict";
import test from "node:test";
import { chargeFromPricing, ledgerUsage, monthPeriodKey, monthStartIso, toolCallCost, toolChargeIsFreePass } from "./cost.ts";

test("ledger usage adds tokens per call to the prompt", () => {
  assert.deepEqual(
    ledgerUsage({ promptTokens: 10, completionTokens: 4, totalTokens: 14 }, {
      inputPerMillion: 1,
      outputPerMillion: 2,
      tokensPerCall: 5,
    }),
    { promptTokens: 15, completionTokens: 4, totalTokens: 19 },
  );
  assert.deepEqual(ledgerUsage(undefined, { inputPerMillion: 2, outputPerMillion: 2, tokensPerCall: 1000 }), {
    promptTokens: 1000,
    completionTokens: 0,
    totalTokens: 1000,
  });
});

test("a model charge includes measured tokens and the per-call bump", () => {
  const charge = chargeFromPricing(
    { promptTokens: 1_000_000, completionTokens: 0, totalTokens: 1_000_000 },
    { inputPerMillion: 2, outputPerMillion: 4, tokensPerCall: 0 },
  );
  assert.equal(charge.costUsd, 2);
  const bumped = chargeFromPricing(
    { promptTokens: 0, completionTokens: 1_000_000, totalTokens: 1_000_000 },
    { inputPerMillion: 2, outputPerMillion: 4, tokensPerCall: 1_000_000 },
  );
  assert.equal(bumped.costUsd, 6);
});

test("a tool with zero tokens per call prices at zero even when rates are set", () => {
  const pricing = { inputPerMillion: 0.5, outputPerMillion: 2, tokensPerCall: 0 };
  assert.equal(toolCallCost(pricing), 0);
  assert.equal(toolChargeIsFreePass(pricing), true);
  assert.equal(toolCallCost({ inputPerMillion: 0.5, outputPerMillion: 2, tokensPerCall: 1000 }), 0.0005);
});

test("a charge is null when either rate is missing", () => {
  assert.equal(
    chargeFromPricing(undefined, { inputPerMillion: 1, outputPerMillion: null, tokensPerCall: 100 }).costUsd,
    null,
  );
});

test("the cap month is a UTC calendar month", () => {
  const when = new Date("2026-03-15T23:00:00.000Z");
  assert.equal(monthPeriodKey(when), "2026-03");
  assert.equal(monthStartIso(when), "2026-03-01T00:00:00.000Z");
});
