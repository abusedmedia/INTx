import assert from "node:assert/strict";
import test from "node:test";
import {
  findOffer,
  initialAgentModel,
  isLlmModel,
  isLlmProviderId,
  modelRefKey,
  normalizeAllowedModels,
  llmKeysPresent,
  offeredModels,
  parseModelRefKey,
  parseStoredAllowed,
  resolveAgentDefaultModel,
  resolveAgentModel,
  resolveAppModel,
} from "../../llm-providers.ts";

test("accepts the built-in providers", () => {
  assert.equal(isLlmProviderId("cloudflare"), true);
  assert.equal(isLlmProviderId("openai"), true);
  assert.equal(isLlmProviderId("anthropic"), true);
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
});

test("normalizes an allowed model list", () => {
  const saved = normalizeAllowedModels("openai", [" gpt-4o ", "gpt-4o-mini"]);
  assert.equal(saved.ok, true);
  if (!saved.ok) return;
  assert.deepEqual(saved.models, ["gpt-4o", "gpt-4o-mini"]);

  assert.equal(normalizeAllowedModels("openai", []).ok, true);
  assert.equal(normalizeAllowedModels("openai", ["gpt-4o", "gpt-4o"]).ok, false);
  assert.equal(normalizeAllowedModels("cloudflare", ["gpt-4o"]).ok, false);
  assert.equal(normalizeAllowedModels("cloudflare", []).ok, true);
});

test("reads a stored list, and falls back to the old single model", () => {
  assert.deepEqual(parseStoredAllowed(null, "@cf/meta/llama-3.3-70b-instruct-fp8-fast"), [
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  ]);
  assert.deepEqual(parseStoredAllowed("[]", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"), []);
  assert.deepEqual(parseStoredAllowed('["gpt-4o","gpt-4o-mini"]', ""), ["gpt-4o", "gpt-4o-mini"]);
  assert.deepEqual(parseStoredAllowed("not-json", "gpt-4o"), []);
});

test("a provider key enables that provider only when the secret is set", () => {
  assert.deepEqual(llmKeysPresent({ openai: " sk-test ", anthropic: "  " }), {
    openai: true,
    anthropic: false,
  });
  assert.deepEqual(llmKeysPresent({}), { openai: false, anthropic: false });
});

test("offers every ready provider and keeps the agent model", () => {
  const offers = offeredModels({
    allowed: {
      cloudflare: ["@cf/meta/llama"],
      openai: ["gpt-4o-mini", "gpt-4o"],
      anthropic: ["claude-sonnet-4-5"],
    },
    keys: { openai: true, anthropic: false },
    cloudflareModel: "@cf/default",
  });
  assert.deepEqual(offers, [
    { provider: "cloudflare", model: "@cf/meta/llama" },
    { provider: "openai", model: "gpt-4o-mini" },
    { provider: "openai", model: "gpt-4o" },
  ]);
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
    allowed: { cloudflare: [], openai: ["gpt-4o"], anthropic: [] },
    keys: { openai: false, anthropic: true },
    cloudflareModel: "@cf/default",
  });
  assert.deepEqual(offers, [{ provider: "cloudflare", model: "@cf/default" }]);
});
