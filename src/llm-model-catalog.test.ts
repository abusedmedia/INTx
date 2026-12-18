import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  builtInCloudflareCatalogModel,
  mergeModelCatalog,
  parseModelCatalogDocument,
} from "./llm-model-catalog.ts";

const repoCatalog = join(dirname(fileURLToPath(import.meta.url)), "..", "catalog", "llm-model-catalog.json");

test("built-in Cloudflare catalog entry follows AI_MODEL", () => {
  const model = builtInCloudflareCatalogModel("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
  assert.ok(model);
  assert.equal(model?.provider, "cloudflare");
  assert.equal(model?.id, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
});

test("mergeModelCatalog adds the default Workers AI model when missing", () => {
  const merged = mergeModelCatalog(
    [{ provider: "openai", id: "gpt-4o", label: "GPT-4o", description: "Test." }],
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  );
  assert.equal(merged[0]?.provider, "cloudflare");
  assert.equal(merged.length, 2);
});

test("the shipped catalog file parses", () => {
  const parsed = parseModelCatalogDocument(JSON.parse(readFileSync(repoCatalog, "utf8")));
  assert.equal("error" in parsed, false);
  if ("error" in parsed) return;
  assert.ok(parsed.models.length > 1);
});