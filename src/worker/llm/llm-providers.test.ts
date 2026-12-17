import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyAllowed,
  findAllowedModel,
  findOffer,
  googleGenerateUrl,
  initialAgentModel,
  isLlmModel,
  isLlmProviderId,
  MAX_ALLOWED_MODELS,
  modelRefKey,
  normalizeAllowedModels,
  llmKeysPresent,
  offeredModels,
  parseModelRefKey,
  parseStoredAllowed,
  providerChatCompletionsUrl,
  providerResponsesUrl,
  resolveAgentDefaultModel,
  resolveAgentModel,
  resolveAppModel,
} from "../../llm-providers.ts";
import { costUsdFromUsage } from "../../llm-usage.ts";

test("accepts the built-in providers", () => {
  assert.equal(isLlmProviderId("cloudflare"), true);
  assert.equal(isLlmProviderId("openai"), true);
  assert.equal(isLlmProviderId("anthropic"), true);
  assert.equal(isLlmProviderId("google"), true);
  assert.equal(isLlmProviderId("openrouter"), true);
  assert.equal(isLlmProviderId("deepseek"), true);
  assert.equal(isLlmProviderId("moonshot"), true);
  assert.equal(isLlmProviderId("xai"), true);
  assert.equal(isLlmProviderId("antrophic"), false);
});

test("checks model ids for each provider", () => {
  assert.equal(isLlmModel("cloudflare", ""), true);
  assert.equal(isLlmModel("cloudflare", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"), true);
  assert.equal(isLlmModel("cloudflare", "gpt-4o-mini"), false);
  assert.equal(isLlmModel("openai", "gpt-4o-mini"), true);
  assert.equal(isLlmModel("openai", ""), false);
  assert.equal(isLlmModel("anthropic", "claude-sonnet-4-5"), true);
  assert.equal(isLlmModel("anthropic", "@cf/meta/llama"), false);
  assert.equal(isLlmModel("openrouter", "openai/gpt-4o-mini"), true);
  assert.equal(isLlmModel("openai", "openai/gpt-4o-mini"), false);
  assert.equal(isLlmModel("google", "gemini-2.5-flash"), true);
});

test("normalizes an allowed model list", () => {
  const saved = normalizeAllowedModels("openai", [" gpt-4o ", "gpt-4o-mini"]);
  assert.equal(saved.ok, true);
  if (!saved.ok) return;
  assert.deepEqual(saved.models, [
    { id: "gpt-4o", inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 },
    { id: "gpt-4o-mini", inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 },
  ]);

  const priced = normalizeAllowedModels("openai", [
    { id: "gpt-4o-mini", inputPerMillion: 0.15, outputPerMillion: 0.6, tokensPerCall: 0 },
  ]);
  assert.equal(priced.ok, true);
  if (!priced.ok) return;
  assert.deepEqual(priced.models, [
    { id: "gpt-4o-mini", inputPerMillion: 0.15, outputPerMillion: 0.6, tokensPerCall: 0 },
  ]);

  const atCap = normalizeAllowedModels(
    "openai",
    Array.from({ length: MAX_ALLOWED_MODELS }, (_, index) => `gpt-${index}`),
  );
  assert.equal(atCap.ok, true);
  assert.equal(
    normalizeAllowedModels(
      "openai",
      Array.from({ length: MAX_ALLOWED_MODELS + 1 }, (_, index) => `gpt-${index}`),
    ).ok,
    false,
  );
  assert.equal(normalizeAllowedModels("openai", []).ok, true);
  assert.equal(normalizeAllowedModels("openai", ["gpt-4o", "gpt-4o"]).ok, false);
  assert.equal(normalizeAllowedModels("cloudflare", ["gpt-4o"]).ok, false);
  assert.equal(normalizeAllowedModels("cloudflare", []).ok, true);
  assert.equal(
    normalizeAllowedModels("openai", [{ id: "gpt-4o", inputPerMillion: -1, outputPerMillion: 1 }]).ok,
    false,
  );
});

test("reads a stored list, and falls back to the old single model", () => {
  assert.deepEqual(parseStoredAllowed(null, "@cf/meta/llama-3.3-70b-instruct-fp8-fast"), [
    { id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 },
  ]);
  assert.deepEqual(parseStoredAllowed("[]", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"), []);
  assert.deepEqual(parseStoredAllowed('["gpt-4o","gpt-4o-mini"]', ""), [
    { id: "gpt-4o", inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 },
    { id: "gpt-4o-mini", inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 },
  ]);
  assert.deepEqual(
    parseStoredAllowed(
      '[{"id":"gpt-4o-mini","inputPerMillion":0.15,"outputPerMillion":0.6}]',
      "",
    ),
    [{ id: "gpt-4o-mini", inputPerMillion: 0.15, outputPerMillion: 0.6, tokensPerCall: 0 }],
  );
  assert.deepEqual(
    parseStoredAllowed(
      '[{"id":"gpt-4o-mini","inputPerMillion":0.15,"outputPerMillion":0.6,"tokensPerCall":250}]',
      "",
    ),
    [{ id: "gpt-4o-mini", inputPerMillion: 0.15, outputPerMillion: 0.6, tokensPerCall: 250 }],
  );
  assert.deepEqual(parseStoredAllowed("not-json", "gpt-4o"), []);
});

test("prices usage from model rates", () => {
  assert.equal(
    costUsdFromUsage(
      { promptTokens: 1_000_000, completionTokens: 500_000, totalTokens: 1_500_000 },
      { inputPerMillion: 1, outputPerMillion: 2 },
    ),
    2,
  );
  assert.equal(
    costUsdFromUsage(
      { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
      { inputPerMillion: 1, outputPerMillion: null },
    ),
    null,
  );
});

test("a provider key enables that provider only when the secret is set", () => {
  const keyed = llmKeysPresent({ OPENAI_API_KEY: " sk-test ", ANTHROPIC_API_KEY: "  " });
  assert.equal(keyed.openai, true);
  assert.equal(keyed.anthropic, false);
  assert.equal(keyed.google, false);
  assert.equal(keyed.openrouter, false);
  assert.equal(keyed.cloudflare, true);
  const empty = llmKeysPresent({});
  assert.equal(empty.openai, false);
  assert.equal(empty.deepseek, false);
  assert.equal(empty.moonshot, false);
  assert.equal(empty.xai, false);
  assert.equal(empty.cloudflare, true);
});

test("OpenAI-compatible hosts use chat completions, and OpenAI keeps responses", () => {
  assert.equal(providerChatCompletionsUrl("openrouter"), "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(providerChatCompletionsUrl("deepseek"), "https://api.deepseek.com/v1/chat/completions");
  assert.equal(providerChatCompletionsUrl("moonshot"), "https://api.moonshot.ai/v1/chat/completions");
  assert.equal(providerChatCompletionsUrl("xai"), "https://api.x.ai/v1/chat/completions");
  assert.equal(providerResponsesUrl("openai"), "https://api.openai.com/v1/responses");
  assert.equal(providerResponsesUrl("openrouter"), null);
  assert.equal(providerChatCompletionsUrl("google"), null);
  assert.equal(
    googleGenerateUrl("gemini-2.5-flash"),
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
  );
});

test("offers every ready provider and keeps the agent model", () => {
  const allowed = {
    ...emptyAllowed(),
    cloudflare: [{ id: "@cf/meta/llama", inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 }],
    openai: [
      { id: "gpt-4o-mini", inputPerMillion: 0.15, outputPerMillion: 0.6, tokensPerCall: 0 },
      { id: "gpt-4o", inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 },
    ],
    anthropic: [{ id: "claude-sonnet-4-5", inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 }],
    openrouter: [{ id: "openai/gpt-4o-mini", inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 }],
  };
  const offers = offeredModels({
    allowed,
    keys: { ...llmKeysPresent({}), openai: true, anthropic: false },
    cloudflareModel: "@cf/default",
  });
  assert.deepEqual(offers, [
    { provider: "cloudflare", model: "@cf/meta/llama" },
    { provider: "openai", model: "gpt-4o-mini" },
    { provider: "openai", model: "gpt-4o" },
  ]);
  assert.deepEqual(findAllowedModel(allowed, "openai", "gpt-4o-mini"), {
    id: "gpt-4o-mini",
    inputPerMillion: 0.15,
    outputPerMillion: 0.6,
    tokensPerCall: 0,
  });
  const openai = offers[1];
  assert.ok(openai);
  assert.equal(modelRefKey(openai), "openai\tgpt-4o-mini");
  assert.deepEqual(parseModelRefKey("openai\tgpt-4o-mini"), { provider: "openai", model: "gpt-4o-mini" });
  assert.equal(findOffer(offers, "anthropic", "claude-sonnet-4-5"), null);

  const initial = initialAgentModel(offers, "@cf/default");
  assert.deepEqual(initial, { provider: "cloudflare", model: "@cf/meta/llama" });
  assert.deepEqual(resolveAgentModel(offers, { provider: "", model: "" }, "@cf/default"), initial);
  assert.deepEqual(
    resolveAgentModel(offers, { provider: "", model: "" }, "@cf/default", {
      provider: "openai",
      model: "gpt-4o",
    }),
    { provider: "openai", model: "gpt-4o" },
  );
  assert.deepEqual(
    resolveAgentModel(offers, { provider: "", model: "" }, "@cf/default", {
      provider: "openai",
      model: "gone",
    }),
    initial,
  );
  assert.deepEqual(resolveAgentModel(offers, { provider: "openai", model: "gpt-4o" }, "@cf/default"), {
    provider: "openai",
    model: "gpt-4o",
  });
  assert.equal(resolveAgentModel(offers, { provider: "openai", model: "gone" }, "@cf/default"), null);
  assert.deepEqual(resolveAppModel(offers, null, "@cf/default"), initial);
  assert.deepEqual(
    resolveAppModel(offers, { provider: "openai", model: "gpt-4o" }, "@cf/default"),
    { provider: "openai", model: "gpt-4o" },
  );
  assert.deepEqual(
    resolveAppModel(offers, { provider: "openai", model: "gone" }, "@cf/default"),
    initial,
  );
  assert.deepEqual(
    resolveAgentDefaultModel(offers, { provider: "openai", model: "gpt-4o-mini" }, null, "@cf/default"),
    { provider: "openai", model: "gpt-4o-mini" },
  );
  assert.deepEqual(
    resolveAgentDefaultModel(offers, { provider: "anthropic", model: "claude-sonnet-4-5" }, null, "@cf/default"),
    initial,
  );
  assert.deepEqual(
    resolveAgentDefaultModel(offers, { provider: "openai", model: "gone" }, { provider: "openai", model: "gpt-4o" }, "@cf/default"),
    { provider: "openai", model: "gpt-4o" },
  );
  assert.deepEqual(resolveAgentDefaultModel(offers, null, null, "@cf/default"), initial);
});

test("an empty Cloudflare list still offers the deployment model", () => {
  const offers = offeredModels({
    allowed: {
      ...emptyAllowed(),
      openai: [{ id: "gpt-4o", inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 }],
    },
    keys: { ...llmKeysPresent({}), openai: false, anthropic: true },
    cloudflareModel: "@cf/default",
  });
  assert.deepEqual(offers, [{ provider: "cloudflare", model: "@cf/default" }]);
});

test("offers a ready custom provider and prices its model", () => {
  const priced = { id: "llama-3.3-70b", inputPerMillion: 0.5, outputPerMillion: 0.8, tokensPerCall: 0 };
  const custom = [{ id: "groq", ready: true, models: [priced] }];
  const offers = offeredModels({
    allowed: emptyAllowed(),
    keys: llmKeysPresent({}),
    cloudflareModel: "",
    custom,
  });
  assert.deepEqual(offers, [{ provider: "groq", model: "llama-3.3-70b" }]);
  assert.deepEqual(findAllowedModel(emptyAllowed(), "groq", "llama-3.3-70b", custom), priced);
  assert.equal(findAllowedModel(emptyAllowed(), "groq", "missing", custom), null);
  const quiet = offeredModels({
    allowed: emptyAllowed(),
    keys: llmKeysPresent({}),
    cloudflareModel: "",
    custom: [{ id: "groq", ready: false, models: [priced] }],
  });
  assert.deepEqual(quiet, []);
  assert.deepEqual(parseModelRefKey("groq\tllama-3.3-70b"), { provider: "groq", model: "llama-3.3-70b" });
});
