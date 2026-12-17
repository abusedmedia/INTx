import assert from "node:assert/strict";
import test from "node:test";
import {
  allocateProviderId,
  normalizeProviderBaseUrl,
  normalizeProviderSecretName,
  uniqueProviderName,
  workerSecretValue,
} from "./llm-custom-provider.ts";
import { parseExportDocument } from "./worker/import/format.ts";
import { buildProviderExport } from "./worker/llm/provider-export.ts";

test("accepts an https base URL and an LLM_ secret name", () => {
  assert.deepEqual(normalizeProviderBaseUrl("https://api.groq.com/openai/v1/"), {
    ok: true,
    url: "https://api.groq.com/openai/v1",
  });
  assert.equal(normalizeProviderBaseUrl("http://api.groq.com/v1").ok, false);
  assert.equal(normalizeProviderBaseUrl("https://user:pass@api.groq.com/v1").ok, false);
  assert.equal(normalizeProviderBaseUrl("https://api.groq.com/v1?x=1").ok, false);
  assert.deepEqual(normalizeProviderSecretName("LLM_GROQ"), { ok: true, secretName: "LLM_GROQ" });
  assert.equal(normalizeProviderSecretName("OPENAI_API_KEY").ok, false);
  assert.equal(normalizeProviderSecretName("LLM_").ok, false);
  assert.equal(workerSecretValue({ LLM_GROQ: " secret ", SESSION_SECRET: "nope" }, "LLM_GROQ"), "secret");
  assert.equal(workerSecretValue({ SESSION_SECRET: "nope" }, "SESSION_SECRET"), null);
});

test("allocates an id that does not collide with a built-in provider", () => {
  assert.equal(allocateProviderId("Groq", []), "groq");
  assert.equal(allocateProviderId("OpenAI", []), "p_openai");
  assert.equal(allocateProviderId("Groq", ["groq"]), "groq_2");
  assert.equal(uniqueProviderName(["Groq"], "groq"), "groq copy");
});

test("a provider export round-trips with its models and secret name", () => {
  const doc = buildProviderExport({
    name: "Groq",
    builtinId: null,
    baseUrl: "https://api.groq.com/openai/v1",
    secretName: "LLM_GROQ",
    models: [{ id: "llama-3.3-70b", inputPerMillion: 0.5, outputPerMillion: 0.8, tokensPerCall: 0 }],
    exportedAt: "2026-01-01T00:00:00.000Z",
  });
  const parsed = parseExportDocument(doc);
  assert.equal("error" in parsed, false);
  if ("error" in parsed) return;
  assert.equal(parsed.primary.kind, "provider");
  const item = parsed.items[0];
  assert.ok(item && item.kind === "provider");
  if (!item || item.kind !== "provider") return;
  assert.equal(item.payload.baseUrl, "https://api.groq.com/openai/v1");
  assert.equal(item.payload.secretName, "LLM_GROQ");
  assert.equal(item.payload.models[0]?.id, "llama-3.3-70b");
  assert.equal(item.payload.models[0]?.inputPerMillion, 0.5);

  const builtin = buildProviderExport({
    name: "OpenAI",
    builtinId: "openai",
    baseUrl: "",
    secretName: "",
    models: [{ id: "gpt-4o-mini", inputPerMillion: 0.15, outputPerMillion: 0.6, tokensPerCall: 0 }],
    exportedAt: "2026-01-01T00:00:00.000Z",
  });
  const builtinParsed = parseExportDocument(builtin);
  assert.equal("error" in builtinParsed, false);
  if ("error" in builtinParsed) return;
  const builtinItem = builtinParsed.items[0];
  assert.ok(builtinItem && builtinItem.kind === "provider" && builtinItem.payload.builtinId === "openai");
});
