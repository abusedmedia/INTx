import { isToolKey } from "../select.ts";
import type { ToolParameters, ToolPlugin, ToolProperty } from "../types.ts";
import { MCP_SERVER_DESCRIPTION } from "./key.ts";

export type RemoteTool = {
  name: string;
  title: string;
  description: string;
  inputSchema: unknown;
};

const PROPERTY_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const PROPERTY_TYPES = new Set(["string", "number", "boolean", "object", "array"]);

export type AssignedTool = {
  key: string;
  remoteName: string;
  title: string;
  description: string;
  parameters: ToolParameters;
};

export function parametersFromSchema(schema: unknown): ToolParameters {
  const record = schema && typeof schema === "object" && !Array.isArray(schema) ? (schema as Record<string, unknown>) : {};
  const source = record.properties && typeof record.properties === "object" && !Array.isArray(record.properties)
    ? (record.properties as Record<string, unknown>)
    : {};
  const properties: Record<string, ToolProperty> = {};
  for (const [name, value] of Object.entries(source)) {
    if (!PROPERTY_NAME.test(name)) continue;
    properties[name] = propertyFrom(value);
  }
  const required = Array.isArray(record.required)
    ? record.required.filter((name): name is string => typeof name === "string" && name in properties)
    : [];
  return { type: "object", properties, required };
}

export function assignMcpTools(instanceKey: string, tools: readonly RemoteTool[]): AssignedTool[] {
  const taken = new Set<string>();
  const assigned: AssignedTool[] = [];
  const sorted = [...tools].sort((a, b) => compareText(a.name, b.name) || compareText(a.title, b.title));
  for (const tool of sorted) {
    const key = callableName(instanceKey, tool.name, taken);
    if (!key) continue;
    assigned.push({
      key,
      remoteName: tool.name,
      title: tool.title || tool.name,
      description: tool.description,
      parameters: parametersFromSchema(tool.inputSchema),
    });
  }
  return assigned;
}

export function mcpToolPlugins(
  instanceKey: string,
  serverName: string,
  serverDescription: string,
  tools: readonly RemoteTool[],
  call: (name: string, args: Record<string, unknown>) => Promise<string>,
): ToolPlugin[] {
  return assignMcpTools(instanceKey, tools).map((tool) => ({
    key: tool.key,
    name: displayName(serverName, tool.title),
    description: modelDescription(serverDescription, tool.remoteName, tool.description),
    parameters: tool.parameters,
    code: "",
    run(args) {
      return call(tool.remoteName, args);
    },
  }));
}

export function remoteToolName(value: string): string | null {
  const name = value.trim();
  if (name.length < 1 || name.length > 128) return null;
  if (/[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

function propertyFrom(value: unknown): ToolProperty {
  const record = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const type = propertyType(record.type);
  const description = propertyDescription(record);
  return description ? { type, description } : { type };
}

function propertyType(value: unknown): string {
  const name = Array.isArray(value) ? value.find((item) => item !== "null") : value;
  if (name === "integer") return "number";
  if (typeof name === "string" && PROPERTY_TYPES.has(name)) return name;
  return "string";
}

function propertyDescription(record: Record<string, unknown>): string {
  const written = typeof record.description === "string" ? record.description.replace(/\s+/g, " ").trim() : "";
  const choices = enumNote(record.enum);
  return `${written}${choices}`.trim().slice(0, 300);
}

function enumNote(value: unknown): string {
  if (!Array.isArray(value)) return "";
  const choices = value
    .filter((item) => ["string", "number", "boolean"].includes(typeof item))
    .slice(0, 8)
    .map((item) => String(item));
  if (choices.length === 0) return "";
  return `${choices.length ? " " : ""}One of: ${choices.join(", ")}.`;
}

function callableName(instanceKey: string, remoteName: string, taken: Set<string>): string | null {
  const base = `${instanceKey}_${slug(remoteName)}`;
  if (!isToolKey(base)) return null;
  if (!taken.has(base)) {
    taken.add(base);
    return base;
  }
  for (let n = 2; n < 100; n += 1) {
    const name = withSuffix(base, n);
    if (name && !taken.has(name)) {
      taken.add(name);
      return name;
    }
  }
  return null;
}

function withSuffix(base: string, n: number): string | null {
  const suffix = `_${n}`;
  const stem = base.slice(0, 64 - suffix.length).replace(/_+$/g, "");
  if (!stem) return null;
  const name = `${stem}${suffix}`;
  return isToolKey(name) ? name : null;
}

export function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function slug(remoteName: string): string {
  const lowered = remoteName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const start = lowered.replace(/^[^a-z]+/, "").replace(/_+$/g, "");
  return (start || "tool").slice(0, 40).replace(/_+$/g, "") || "tool";
}

function displayName(serverName: string, title: string): string {
  const server = serverName.replace(/\s+/g, " ").trim();
  const label = title.replace(/\s+/g, " ").trim() || "Tool";
  const combined = server && server !== label ? `${server}: ${label}` : label;
  return combined.slice(0, 80);
}

function modelDescription(serverDescription: string, remoteName: string, remoteDescription: string): string {
  const detail = remoteDescription.replace(/\s+/g, " ").trim();
  const text = detail ? `${remoteName}: ${detail}` : remoteName;
  const note = serverDescription.replace(/\s+/g, " ").trim();
  if (!note || note === MCP_SERVER_DESCRIPTION) return text.slice(0, 500);
  return `${note.slice(0, 180)} ${text}`.slice(0, 500);
}
