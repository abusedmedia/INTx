import { MCP_PLUGIN_KEY } from "../../tools/mcp/key.ts";
import { isToolKey } from "../../tools/select.ts";
import type { ToolCallContext, ToolParameters, ToolPlugin, ToolProperty } from "../../tools/types.ts";
import { bindFollowKey, resolveFollowKey } from "./followup-run.ts";
import { bumpToolCacheGeneration } from "./tool-cache.ts";

const PRESET_NAME = /^[a-z][a-z0-9_]{0,39}$/;
const PRESET_KEY = /^(t[0-9a-f]{20})_([a-z][a-z0-9_]{0,39})$/;
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const FIELD_TYPES = new Set(["string", "number", "boolean"]);
const EXACT_PLACEHOLDER = /^\{\{([A-Za-z_][A-Za-z0-9_]{0,63})\}\}$/;
const MAX_PRESETS = 16;
const MAX_FIELDS = 16;
const MAX_SCHEMA = 8_000;
const MAX_PAYLOAD = 8_000;
const MAX_DESCRIPTION = 300;
const VALUE_LIMIT = 100_000;

export type PresetFieldType = "string" | "number" | "boolean";

export type PresetField = {
  name: string;
  type: PresetFieldType;
  description: string;
  required: boolean;
};

export type ToolPreset = {
  name: string;
  enabled: boolean;
  description: string;
  inputSchema: string;
  fixedPayload: string;
};

export type ToolPresetRow = ToolPreset & {
  toolKey: string;
};

type PresetBinding = {
  base: ToolPlugin;
  preset: ToolPreset;
};

const presetBindings = new WeakMap<object, PresetBinding>();

/** Only template tool instances other than MCP servers support presets. */
export function presetCapable(meta: { pluginKey: string } | undefined | null): boolean {
  return Boolean(meta && meta.pluginKey !== MCP_PLUGIN_KEY);
}

export function isPresetName(name: string): boolean {
  return PRESET_NAME.test(name);
}

export function presetCallableKey(toolKey: string, presetName: string): string {
  return `${toolKey}_${presetName}`;
}

export function parsePresetKey(key: string): { toolKey: string; presetName: string } | null {
  const match = PRESET_KEY.exec(key);
  if (!match) return null;
  return { toolKey: match[1]!, presetName: match[2]! };
}

export function presetInputParameters(inputSchema: string): ToolParameters {
  const parsed = readPresetInputSchema(inputSchema);
  if ("error" in parsed) return { type: "object", properties: {}, required: [] };
  const properties: Record<string, ToolProperty> = {};
  const required: string[] = [];
  for (const field of parsed.fields) {
    properties[field.name] = {
      type: field.type,
      ...(field.description ? { description: field.description } : {}),
    };
    if (field.required) required.push(field.name);
  }
  return { type: "object", properties, required };
}

export function readToolPresetsInput(
  value: unknown,
  baseParameters?: ToolParameters,
): { presets: ToolPreset[] } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Send the presets." };
  const list = (value as { presets?: unknown }).presets;
  if (!Array.isArray(list)) return { error: "Send the presets." };
  if (list.length > MAX_PRESETS) return { error: `Save at most ${MAX_PRESETS} presets.` };
  const presets: ToolPreset[] = [];
  const names = new Set<string>();
  for (const item of list) {
    const read = readToolPresetInput(item, baseParameters);
    if ("error" in read) return read;
    if (!read.preset) continue;
    if (names.has(read.preset.name)) {
      return { error: `${read.preset.name} is already a preset.` };
    }
    names.add(read.preset.name);
    presets.push(read.preset);
  }
  return { presets };
}

export function readToolPresetInput(
  value: unknown,
  baseParameters?: ToolParameters,
): { preset: ToolPreset | null } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Send each preset." };
  const body = value as Record<string, unknown>;
  const inputText = jsonText(body.inputSchema);
  const fixedText = jsonText(body.fixedPayload);
  if (
    typeof body.name !== "string" ||
    typeof body.enabled !== "boolean" ||
    (body.description !== undefined && typeof body.description !== "string") ||
    inputText === null ||
    fixedText === null
  ) {
    return { error: "Send each preset." };
  }

  const name = body.name.trim().toLowerCase();
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const trimmedInput = inputText.trim();
  const trimmedFixed = fixedText.trim();

  if (
    !name &&
    !body.enabled &&
    !description &&
    (!trimmedInput || trimmedInput === "{}") &&
    (!trimmedFixed || trimmedFixed === "{}")
  ) {
    return { preset: null };
  }

  if (!PRESET_NAME.test(name)) {
    return {
      error: "Name each preset with lowercase letters, numbers, and underscores, starting with a letter (at most 40 characters).",
    };
  }
  if (description.length > MAX_DESCRIPTION) {
    return { error: `Keep the preset description within ${MAX_DESCRIPTION} characters.` };
  }
  if (trimmedInput.length > MAX_SCHEMA) {
    return { error: "The input schema is too long." };
  }
  if (trimmedFixed.length > MAX_PAYLOAD) {
    return { error: "The fixed payload is too long." };
  }

  const input = readPresetInputSchema(trimmedInput || "{}");
  if ("error" in input) return input;
  const fixed = readFixedPayloadObject(trimmedFixed || "{}");
  if ("error" in fixed) return fixed;

  const placeholderError = validatePresetDefinition(input.fields, fixed.value, baseParameters);
  if (placeholderError) return { error: placeholderError };

  return {
    preset: {
      name,
      enabled: body.enabled,
      description,
      inputSchema: formatPresetInputSchema(input.fields),
      fixedPayload: JSON.stringify(fixed.value, null, 2),
    },
  };
}

export function mergePresetPayload(
  preset: Pick<ToolPreset, "inputSchema" | "fixedPayload">,
  callerArgs: unknown,
  baseParameters?: ToolParameters,
): { args: Record<string, unknown> } | { error: string } {
  if (!callerArgs || typeof callerArgs !== "object" || Array.isArray(callerArgs)) {
    return { error: "Send the preset input as an object." };
  }
  const input = readPresetInputSchema(preset.inputSchema);
  if ("error" in input) return input;
  const fixed = readFixedPayloadObject(preset.fixedPayload);
  if ("error" in fixed) return fixed;

  const payload = callerArgs as Record<string, unknown>;
  const fields = new Map(input.fields.map((field) => [field.name, field]));
  for (const key of Object.keys(payload)) {
    if (!fields.has(key)) return { error: `${key} is not an input field on this preset.` };
  }

  const values = new Map<string, string | number | boolean>();
  for (const field of input.fields) {
    const present = Object.prototype.hasOwnProperty.call(payload, field.name) && payload[field.name] !== undefined;
    if (!present) {
      if (field.required) return { error: `Send ${field.name}.` };
      continue;
    }
    const read = readFieldValue(field, payload[field.name]);
    if ("error" in read) return read;
    values.set(field.name, read.value);
  }

  const refs = new Set<string>();
  collectPlaceholders(fixed.value, refs);
  for (const ref of refs) {
    if (!fields.has(ref)) return { error: `Placeholder {{${ref}}} is not an input field.` };
  }

  const resolved = resolveFixedObject(fixed.value, values);
  const merged: Record<string, unknown> = { ...resolved };

  for (const field of input.fields) {
    if (refs.has(field.name)) continue;
    if (Object.prototype.hasOwnProperty.call(fixed.value, field.name)) {
      return { error: `${field.name} is locked by this preset.` };
    }
    if (values.has(field.name)) {
      merged[field.name] = values.get(field.name);
    }
  }

  if (baseParameters) {
    const baseError = validateAgainstBaseParameters(merged, baseParameters);
    if (baseError) return { error: baseError };
  }

  return { args: merged };
}

export function buildPresetPlugin(base: ToolPlugin, preset: ToolPreset): ToolPlugin {
  const key = presetCallableKey(base.key, preset.name);
  const parameters = presetInputParameters(preset.inputSchema);
  const description = preset.description.trim() || `${base.name} preset ${preset.name}.`;
  const plugin: ToolPlugin = {
    key,
    name: `${base.name} · ${preset.name}`,
    description,
    parameters,
    code: base.code,
    run(args, env, values, context?: ToolCallContext) {
      const merged = mergePresetPayload(preset, args, base.parameters);
      if ("error" in merged) return JSON.stringify({ error: merged.error });
      return base.run(merged.args, env, values, context);
    },
  };
  bindFollowKey(plugin, base.key);
  presetBindings.set(plugin, { base, preset });
  return plugin;
}

/**
 * Resolves preset arguments ahead of execution so Activities and webhooks record the
 * actual payload sent to the underlying tool instance.
 */
export function preparePluginCall(
  plugin: ToolPlugin,
  rawArgs: Record<string, unknown>,
): { plugin: ToolPlugin; args: Record<string, unknown>; instanceKey: string } | { error: string } {
  const bound = presetBindings.get(plugin);
  if (!bound) {
    return { plugin, args: rawArgs, instanceKey: resolveFollowKey(plugin, plugin.key) };
  }
  const merged = mergePresetPayload(bound.preset, rawArgs, bound.base.parameters);
  if ("error" in merged) return merged;
  return { plugin: bound.base, args: merged.args, instanceKey: bound.base.key };
}

export async function readToolPresets(env: Env, toolKey: string): Promise<ToolPreset[]> {
  const result = await env.DB.prepare(
    `SELECT name, enabled, description, input_schema, fixed_payload
     FROM tool_presets
     WHERE tool_key = ?
     ORDER BY name`,
  )
    .bind(toolKey)
    .all<{
      name: string;
      enabled: number;
      description: string;
      input_schema: string;
      fixed_payload: string;
    }>();
  return result.results.map(presetFromRow);
}

export async function listAllToolPresets(env: Env): Promise<Map<string, ToolPreset[]>> {
  const result = await env.DB.prepare(
    `SELECT tool_key, name, enabled, description, input_schema, fixed_payload
     FROM tool_presets
     ORDER BY tool_key, name`,
  ).all<{
    tool_key: string;
    name: string;
    enabled: number;
    description: string;
    input_schema: string;
    fixed_payload: string;
  }>();
  const byTool = new Map<string, ToolPreset[]>();
  for (const row of result.results) {
    const list = byTool.get(row.tool_key) ?? [];
    list.push(presetFromRow(row));
    byTool.set(row.tool_key, list);
  }
  return byTool;
}

export async function listEnabledToolPresets(env: Env): Promise<ToolPresetRow[]> {
  const result = await env.DB.prepare(
    `SELECT tool_key, name, enabled, description, input_schema, fixed_payload
     FROM tool_presets
     WHERE enabled = 1
     ORDER BY tool_key, name`,
  ).all<{
    tool_key: string;
    name: string;
    enabled: number;
    description: string;
    input_schema: string;
    fixed_payload: string;
  }>();
  return result.results.map((row) => ({ toolKey: row.tool_key, ...presetFromRow(row) }));
}

export async function writeToolPresets(env: Env, toolKey: string, presets: readonly ToolPreset[]): Promise<void> {
  const kept = new Set(presets.map((preset) => preset.name));
  const statements = [
    env.DB.prepare("DELETE FROM tool_presets WHERE tool_key = ?").bind(toolKey),
    ...presets.map((preset) =>
      env.DB.prepare(
        `INSERT INTO tool_presets (tool_key, name, enabled, description, input_schema, fixed_payload)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(
        toolKey,
        preset.name,
        preset.enabled ? 1 : 0,
        preset.description,
        preset.inputSchema,
        preset.fixedPayload,
      ),
    ),
  ];
  if (kept.size === 0) {
    statements.push(
      env.DB.prepare("DELETE FROM agent_tool_presets WHERE tool_key = ?").bind(toolKey),
      env.DB.prepare("DELETE FROM app_tool_presets WHERE tool_key = ?").bind(toolKey),
    );
  } else {
    const placeholders = [...kept].map(() => "?").join(", ");
    statements.push(
      env.DB.prepare(
        `DELETE FROM agent_tool_presets WHERE tool_key = ? AND preset_name NOT IN (${placeholders})`,
      ).bind(toolKey, ...kept),
      env.DB.prepare(
        `DELETE FROM app_tool_presets WHERE tool_key = ? AND preset_name NOT IN (${placeholders})`,
      ).bind(toolKey, ...kept),
    );
  }
  await env.DB.batch(statements);
  await bumpToolCacheGeneration(env, toolKey);
}

/** Resolves a callable key to either a base enabled tool or an enabled preset virtual plugin. */
export async function resolveCallablePlugin(
  env: Env,
  catalog: {
    tools: readonly ToolPlugin[];
    enabled: ReadonlyMap<string, boolean>;
    instances: ReadonlyMap<string, { pluginKey: string }>;
  },
  key: string,
): Promise<{ plugin: ToolPlugin; instanceKey: string } | null> {
  if (!isToolKey(key)) return null;
  const direct = catalog.tools.find((item) => item.key === key);
  if (direct) {
    if (catalog.enabled.get(key) === false) return null;
    return { plugin: direct, instanceKey: key };
  }
  const parsed = parsePresetKey(key);
  if (!parsed) return null;
  const base = catalog.tools.find((item) => item.key === parsed.toolKey);
  if (!base || catalog.enabled.get(parsed.toolKey) === false) return null;
  if (!presetCapable(catalog.instances.get(parsed.toolKey))) return null;
  const presets = await readToolPresets(env, parsed.toolKey);
  const preset = presets.find((item) => item.name === parsed.presetName && item.enabled);
  if (!preset) return null;
  return { plugin: buildPresetPlugin(base, preset), instanceKey: parsed.toolKey };
}

function presetFromRow(row: {
  name: string;
  enabled: number;
  description: string;
  input_schema: string;
  fixed_payload: string;
}): ToolPreset {
  return {
    name: row.name,
    enabled: row.enabled === 1,
    description: row.description,
    inputSchema: row.input_schema,
    fixedPayload: row.fixed_payload,
  };
}

function jsonText(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object" && !Array.isArray(value)) {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return null;
    }
  }
  return null;
}

export function readPresetInputSchema(text: string): { fields: PresetField[] } | { error: string } {
  const trimmed = text.trim();
  if (!trimmed || trimmed === "{}") return { fields: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { error: "Input schema must be valid JSON." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { error: "Input schema must be a JSON object." };
  }
  const record = parsed as { type?: unknown; properties?: unknown; required?: unknown };
  if (record.type === undefined && record.properties === undefined && record.required === undefined) {
    return { fields: [] };
  }
  if (record.type !== "object") return { error: 'Input schema type must be "object".' };
  const rawProps = record.properties ?? {};
  if (!rawProps || typeof rawProps !== "object" || Array.isArray(rawProps)) {
    return { error: "Input schema properties must be an object." };
  }
  const entries = Object.entries(rawProps as Record<string, unknown>);
  if (entries.length > MAX_FIELDS) return { error: `Use at most ${MAX_FIELDS} input fields.` };

  const requiredSet = new Set<string>();
  if (record.required !== undefined) {
    if (!Array.isArray(record.required) || record.required.some((item) => typeof item !== "string")) {
      return { error: "Input schema required must be a list of field names." };
    }
    for (const item of record.required as string[]) requiredSet.add(item);
  }

  const fields: PresetField[] = [];
  for (const [name, raw] of entries) {
    if (!FIELD_NAME.test(name)) {
      return { error: `${name} is not a valid input field name.` };
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { error: `Describe input field ${name} as an object.` };
    }
    const prop = raw as { type?: unknown; description?: unknown };
    if (typeof prop.type !== "string" || !FIELD_TYPES.has(prop.type)) {
      return { error: `Field ${name} must be string, number, or boolean.` };
    }
    const description = typeof prop.description === "string" ? prop.description.trim() : "";
    if (description.length > MAX_DESCRIPTION) {
      return { error: `Keep field ${name} description within ${MAX_DESCRIPTION} characters.` };
    }
    fields.push({
      name,
      type: prop.type as PresetFieldType,
      description,
      required: requiredSet.has(name),
    });
  }
  for (const req of requiredSet) {
    if (!fields.some((field) => field.name === req)) {
      return { error: `Required field ${req} is not in properties.` };
    }
  }
  return { fields };
}

function formatPresetInputSchema(fields: readonly PresetField[]): string {
  if (fields.length === 0) return "{}";
  const properties: Record<string, { type: PresetFieldType; description?: string }> = {};
  const required: string[] = [];
  for (const field of fields) {
    properties[field.name] = {
      type: field.type,
      ...(field.description ? { description: field.description } : {}),
    };
    if (field.required) required.push(field.name);
  }
  return JSON.stringify(
    {
      type: "object",
      properties,
      ...(required.length > 0 ? { required } : {}),
    },
    null,
    2,
  );
}

function readFixedPayloadObject(text: string): { value: Record<string, unknown> } | { error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { value: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { error: "Fixed payload must be valid JSON." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { error: "Fixed payload must be a JSON object." };
  }
  return { value: parsed as Record<string, unknown> };
}

function collectPlaceholders(value: unknown, refs: Set<string>): void {
  if (typeof value === "string") {
    const pattern = /\{\{([A-Za-z_][A-Za-z0-9_]{0,63})\}\}/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(value)) !== null) {
      refs.add(match[1]!);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectPlaceholders(item, refs);
    return;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) {
      collectPlaceholders(item, refs);
    }
  }
}

function resolveFixedValue(
  value: unknown,
  values: ReadonlyMap<string, string | number | boolean>,
  inArray: boolean,
): unknown {
  if (typeof value === "string") {
    const exact = EXACT_PLACEHOLDER.exec(value);
    if (exact) {
      const name = exact[1]!;
      if (values.has(name)) return values.get(name);
      return inArray ? null : undefined;
    }
    return value.replace(/\{\{([A-Za-z_][A-Za-z0-9_]{0,63})\}\}/g, (_whole, name: string) => {
      if (!values.has(name)) return "";
      return String(values.get(name));
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveFixedValue(item, values, true));
  }
  if (value && typeof value === "object") {
    return resolveFixedObject(value as Record<string, unknown>, values);
  }
  return value;
}

function resolveFixedObject(
  source: Record<string, unknown>,
  values: ReadonlyMap<string, string | number | boolean>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(source)) {
    const next = resolveFixedValue(item, values, false);
    if (next !== undefined) out[key] = next;
  }
  return out;
}

function validatePresetDefinition(
  fields: readonly PresetField[],
  fixed: Record<string, unknown>,
  baseParameters?: ToolParameters,
): string | null {
  const fieldMap = new Map(fields.map((field) => [field.name, field]));
  const refs = new Set<string>();
  collectPlaceholders(fixed, refs);

  for (const ref of refs) {
    if (!fieldMap.has(ref)) {
      return `Placeholder {{${ref}}} must be declared in the input schema.`;
    }
  }

  for (const field of fields) {
    if (!refs.has(field.name) && Object.prototype.hasOwnProperty.call(fixed, field.name)) {
      return `${field.name} is locked in the fixed payload.`;
    }
  }

  if (baseParameters) {
    const baseProps = baseParameters.properties ?? {};
    const hasProps = Object.keys(baseProps).length > 0;
    if (hasProps) {
      for (const key of Object.keys(fixed)) {
        if (!Object.prototype.hasOwnProperty.call(baseProps, key)) {
          return `${key} is not a parameter on this tool.`;
        }
        const prop = baseProps[key]!;
        const value = fixed[key];
        const hasPlaceholder = valueHasPlaceholder(value);
        if (!hasPlaceholder) {
          const check = checkPropertyValue(key, value, prop);
          if (check) return check;
        }
      }
      for (const field of fields) {
        if (refs.has(field.name)) continue;
        if (!Object.prototype.hasOwnProperty.call(baseProps, field.name)) {
          return `${field.name} is not a parameter on this tool.`;
        }
      }
    }
    for (const req of baseParameters.required ?? []) {
      const providedByFixed = Object.prototype.hasOwnProperty.call(fixed, req);
      const providedByRequiredInput = !refs.has(req) && fieldMap.get(req)?.required === true;
      if (!providedByFixed && !providedByRequiredInput) {
        return `Set ${req} in the fixed payload or require it in the input schema.`;
      }
    }
  }

  return null;
}

function valueHasPlaceholder(value: unknown): boolean {
  const refs = new Set<string>();
  collectPlaceholders(value, refs);
  return refs.size > 0;
}

function readFieldValue(
  field: PresetField,
  raw: unknown,
): { value: string | number | boolean } | { error: string } {
  if (field.type === "string") {
    if (typeof raw !== "string") return { error: `${field.name} must be text.` };
    if (raw.length > VALUE_LIMIT) return { error: `${field.name} is too long.` };
    return { value: raw };
  }
  if (field.type === "number") {
    if (typeof raw !== "number" || !Number.isFinite(raw)) return { error: `${field.name} must be a number.` };
    return { value: raw };
  }
  if (typeof raw !== "boolean") return { error: `${field.name} must be true or false.` };
  return { value: raw };
}

function validateAgainstBaseParameters(
  args: Record<string, unknown>,
  baseParameters: ToolParameters,
): string | null {
  for (const req of baseParameters.required ?? []) {
    if (!Object.prototype.hasOwnProperty.call(args, req) || args[req] === undefined) {
      return `Missing required parameter ${req}.`;
    }
  }
  const props = baseParameters.properties ?? {};
  for (const [key, value] of Object.entries(args)) {
    const prop = props[key];
    if (!prop) continue;
    const error = checkPropertyValue(key, value, prop);
    if (error) return error;
  }
  return null;
}

function checkPropertyValue(key: string, value: unknown, prop: ToolProperty): string | null {
  if (prop.type === "string" && typeof value !== "string") return `${key} must be text.`;
  if (prop.type === "number" && (typeof value !== "number" || !Number.isFinite(value))) return `${key} must be a number.`;
  if (prop.type === "boolean" && typeof value !== "boolean") return `${key} must be true or false.`;
  if (prop.type === "array" && !Array.isArray(value)) return `${key} must be a list.`;
  if (prop.type === "object" && (!value || typeof value !== "object" || Array.isArray(value))) {
    return `${key} must be an object.`;
  }
  if (prop.enum && prop.enum.length > 0 && (typeof value !== "string" || !prop.enum.includes(value))) {
    return `${key} must be one of: ${prop.enum.join(", ")}.`;
  }
  return null;
}
