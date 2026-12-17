import { isLlmProviderId, llmProvider, type LlmAllowedModel, type LlmProviderId } from "../../llm-providers.ts";
import { EXPORT_FORMAT, EXPORT_VERSION, slugFor, type ExportDocument, type ProviderPayload } from "../import/format.ts";
import { readLlmPublic } from "./llm-config.ts";

export function buildProviderExport(input: {
  name: string;
  builtinId: LlmProviderId | null;
  baseUrl: string;
  secretName: string;
  models: LlmAllowedModel[];
  exportedAt?: string;
}): ExportDocument {
  const ref = slugFor(input.name, new Set());
  const payload: ProviderPayload = {
    name: input.name,
    builtinId: input.builtinId,
    baseUrl: input.builtinId ? "" : input.baseUrl,
    secretName: input.builtinId ? "" : input.secretName,
    models: input.models.map((model) => ({ ...model })),
  };
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    primary: { kind: "provider", ref },
    items: [{ ref, kind: "provider", payload }],
    edges: [],
    warnings: [],
  };
}

export async function exportProvider(env: Env, id: string): Promise<ExportDocument | { error: string }> {
  const pub = await readLlmPublic(env);
  if (isLlmProviderId(id)) {
    return buildProviderExport({
      name: llmProvider(id).label,
      builtinId: id,
      baseUrl: "",
      secretName: "",
      models: pub.allowed[id],
    });
  }
  const custom = pub.custom.find((item) => item.id === id);
  if (!custom) return { error: "That provider is not on this deployment." };
  return buildProviderExport({
    name: custom.name,
    builtinId: null,
    baseUrl: custom.baseUrl,
    secretName: custom.secretName,
    models: custom.models,
  });
}
