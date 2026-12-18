import { editingForUser, sectionsForUser } from "../access/groups-db.ts";
import { userIsAdmin } from "../auth/auth.ts";
import type { CatalogModel } from "../../llm-model-catalog.ts";
import { writeModelCatalog } from "./model-catalog-db.ts";

export type ModelCatalogImportResult = {
  primary: { kind: "model-catalog"; id: string; name: string; ref: string };
  created: { kind: "model-catalog"; id: string; name: string; ref: string }[];
  warnings: string[];
};

export async function importModelCatalog(
  env: Env,
  user: { id: string; email: string },
  models: CatalogModel[],
  options: { dryRun?: boolean } = {},
): Promise<ModelCatalogImportResult | { error: string }> {
  const admin = userIsAdmin(env, user.email);
  const [sections, editing] = await Promise.all([
    sectionsForUser(env, user.id, admin),
    editingForUser(env, user.id, admin),
  ]);
  if (!sections.includes("models")) return { error: "This section is not open to you." };
  if (!editing.includes("models")) return { error: "Editing is not open for this section." };
  if (models.length === 0) return { error: "The catalog has no models." };
  const primary = {
    kind: "model-catalog" as const,
    id: "model-catalog",
    name: "Model catalog",
    ref: "model-catalog",
  };
  if (!options.dryRun) await writeModelCatalog(env, models);
  return { primary, created: [primary], warnings: [] };
}