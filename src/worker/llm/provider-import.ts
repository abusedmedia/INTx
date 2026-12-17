import { editingForUser, sectionsForUser } from "../access/groups-db.ts";
import { userIsAdmin } from "../auth/auth.ts";
import {
  allocateProviderId,
  MAX_CUSTOM_PROVIDERS,
  uniqueProviderName,
} from "../../llm-custom-provider.ts";
import { llmProvider } from "../../llm-providers.ts";
import type { ExportDocument, ItemKind } from "../import/format.ts";
import { deleteCustomProvider, insertCustomProvider, listCustomProviders } from "./custom-provider-db.ts";
import { writeLlmSettings } from "./llm-config.ts";

type Imported = { kind: ItemKind; id: string; name: string; ref: string };

export async function importProvider(
  env: Env,
  user: { id: string; email: string },
  doc: ExportDocument,
  options: { dryRun?: boolean } = {},
): Promise<{ primary: Imported; created: Imported[]; warnings: string[] } | { error: string }> {
  if (doc.primary.kind !== "provider" || doc.items.length !== 1) return { error: "Import one provider at a time." };
  const item = doc.items[0];
  if (!item || item.kind !== "provider" || item.ref !== doc.primary.ref) {
    return { error: "Import one provider at a time." };
  }
  const admin = userIsAdmin(env, user.email);
  const [sections, editing] = await Promise.all([
    sectionsForUser(env, user.id, admin),
    editingForUser(env, user.id, admin),
  ]);
  if (!sections.includes("models")) return { error: "This section is not open to you." };
  if (!editing.includes("models")) return { error: "Editing is not open for this section." };

  const warnings = [...doc.warnings];
  if (item.payload.builtinId) {
    const label = llmProvider(item.payload.builtinId).label;
    const primary = { kind: "provider" as const, id: item.payload.builtinId, name: label, ref: item.ref };
    if (!options.dryRun) {
      const error = await writeLlmSettings(env, { provider: item.payload.builtinId, models: item.payload.models });
      if (error) return { error };
    }
    return { primary, created: [primary], warnings };
  }

  const rows = await listCustomProviders(env);
  if (rows.length >= MAX_CUSTOM_PROVIDERS) return { error: `Add at most ${MAX_CUSTOM_PROVIDERS} providers.` };
  const name = uniqueProviderName(rows.map((row) => row.name), item.payload.name);
  if (options.dryRun) {
    const primary = { kind: "provider" as const, id: "", name, ref: item.ref };
    return { primary, created: [primary], warnings };
  }
  const id = allocateProviderId(name, rows.map((row) => row.id));
  if (!id) return { error: "Choose a different provider name." };
  await insertCustomProvider(env, {
    id,
    name,
    baseUrl: item.payload.baseUrl,
    secretName: item.payload.secretName,
  });
  const error = await writeLlmSettings(env, { provider: id, models: item.payload.models });
  if (error) {
    await deleteCustomProvider(env, id);
    return { error };
  }
  const primary = { kind: "provider" as const, id, name, ref: item.ref };
  return { primary, created: [primary], warnings };
}
