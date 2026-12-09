const TOOL_KEY = /^[a-z][a-z0-9_]{0,63}$/;

export type ConnectModel = {
  toolKey: string;
  label: string;
};

export function readConnectModel(value: unknown): ConnectModel | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as { toolKey?: unknown; label?: unknown };
  if (typeof record.toolKey !== "string" || !TOOL_KEY.test(record.toolKey)) return null;
  const label = typeof record.label === "string" ? record.label.trim() : "";
  if (!label || label.length > 80) return null;
  return { toolKey: record.toolKey, label };
}
