import type { ToolSetting, ToolSettingValue } from "../../tools/types.ts";

export function secretNamesOnTool(tool: {
  secrets: readonly string[];
  settings: Record<string, ToolSettingValue> | null;
  fields: readonly ToolSetting[] | null;
}): string[] {
  const names: string[] = [];
  for (const name of tool.secrets) pushName(names, name);
  const settings = tool.settings ?? {};
  for (const field of tool.fields ?? []) collectFieldName(names, field, settings);
  return names;
}

export function secretSetup(
  env: object,
  names: readonly string[],
): { secrets: { name: string; set: boolean }[]; instruction?: string } {
  const secrets = names.map((name) => ({ name, set: secretIsSet(env, name) }));
  const missing = secrets.filter((item) => !item.set).map((item) => item.name);
  if (missing.length === 0) return { secrets };
  return {
    secrets,
    instruction: `Set each missing name with wrangler secret put NAME, and add that name to secrets.required. Missing: ${missing.join(", ")}.`,
  };
}

function collectFieldName(names: string[], field: ToolSetting, settings: Record<string, ToolSettingValue>) {
  if (field.type === "secret") pushName(names, settings[field.key]);
  if (field.type !== "secrets" || !Array.isArray(settings[field.key])) return;
  for (const item of settings[field.key]) {
    if (item && typeof item === "object" && "name" in item) pushName(names, item.name);
  }
}

function pushName(names: string[], value: unknown) {
  if (typeof value !== "string") return;
  const name = value.trim();
  if (name && !names.includes(name)) names.push(name);
}

function secretIsSet(env: object, name: string): boolean {
  const raw = (env as Record<string, unknown>)[name];
  return typeof raw === "string" && raw.trim().length > 0;
}
