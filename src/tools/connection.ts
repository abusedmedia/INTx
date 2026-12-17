import { MCP_PLUGIN_KEY } from "./mcp/key.ts";

export const SHARED_SUBJECT = "shared";

const CONNECTION_PLUGINS = new Set(["gmail", "drive", "sheets", "docs", MCP_PLUGIN_KEY]);

export function toolUsesConnection(pluginKey: string): boolean {
  return CONNECTION_PLUGINS.has(pluginKey);
}

export type AccountMode = "shared" | "personal";

export type ConnectionRequired = {
  connection: "required";
  toolKey: string;
  name: string;
  mode: AccountMode;
};

const TOOL_KEY = /^[a-z][a-z0-9_]{0,63}$/;
const RECORD_ID = /^[A-Za-z0-9_-]{1,80}$/;

export function accountMode(values: { account?: unknown } | undefined, fallback: AccountMode = "shared"): AccountMode {
  if (values?.account === "personal") return "personal";
  if (values?.account === "shared") return "shared";
  return fallback;
}

export function grantSubject(mode: AccountMode, userId: string): string {
  return mode === "personal" ? userId : SHARED_SUBJECT;
}

/** Shared connect from an app or agent page; access to that tool was checked when sign-in started. */
export function sharedConnectFromAppOrAgent(returnPath: string): boolean {
  if (!returnPath.startsWith("/") || returnPath.startsWith("//") || returnPath.length > 500) return false;
  try {
    const url = new URL(returnPath, "https://intx.local");
    if (url.origin !== "https://intx.local" || url.username || url.password) return false;
    if (url.pathname === "/agents" && url.searchParams.get("a")) return true;
    if (url.pathname === "/apps" && url.searchParams.get("i")) return true;
  } catch {
    return false;
  }
  return false;
}

export function connectionRequired(toolKey: string, name: string, mode: AccountMode): string {
  const body: ConnectionRequired = {
    connection: "required",
    toolKey,
    name: name.trim().slice(0, 80) || "Account",
    mode,
  };
  return JSON.stringify(body);
}

export type PickerView = "drive" | "sheets" | "docs";

export type PickerRequired = {
  picker: "required";
  toolKey: string;
  name: string;
  mode: AccountMode;
  view: PickerView;
};

const PICKER_VIEWS = new Set<PickerView>(["drive", "sheets", "docs"]);

export function pickerRequired(toolKey: string, name: string, mode: AccountMode, view: PickerView): string {
  const body: PickerRequired = {
    picker: "required",
    toolKey,
    name: name.trim().slice(0, 80) || "Account",
    mode,
    view,
  };
  return JSON.stringify(body);
}

export function readPickerRequired(text: string): PickerRequired | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.picker !== "required") return null;
  if (typeof record.toolKey !== "string" || !TOOL_KEY.test(record.toolKey)) return null;
  if (record.mode !== "shared" && record.mode !== "personal") return null;
  if (typeof record.view !== "string" || !PICKER_VIEWS.has(record.view as PickerView)) return null;
  const name = typeof record.name === "string" && record.name.trim() ? record.name.trim().slice(0, 80) : "Account";
  return { picker: "required", toolKey: record.toolKey, name, mode: record.mode, view: record.view as PickerView };
}

export function readConnectionRequired(text: string): ConnectionRequired | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.connection !== "required") return null;
  if (typeof record.toolKey !== "string" || !TOOL_KEY.test(record.toolKey)) return null;
  if (record.mode !== "shared" && record.mode !== "personal") return null;
  const name = typeof record.name === "string" && record.name.trim() ? record.name.trim().slice(0, 80) : "Account";
  return { connection: "required", toolKey: record.toolKey, name, mode: record.mode };
}

/** Same-origin return path for an app, an agent, or the tool page. */
export function connectionReturnPath(
  value: string,
  allowed: { appId?: string; agentId?: string; toolKey?: string },
): string | null {
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.length > 500) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value, "https://intx.local");
  } catch {
    return null;
  }
  if (url.origin !== "https://intx.local" || url.username || url.password || url.hash) return null;
  const path = `${url.pathname}${url.search}`;
  if (allowed.appId && RECORD_ID.test(allowed.appId) && url.pathname === "/apps" && url.searchParams.get("i") === allowed.appId) {
    return path;
  }
  if (
    allowed.agentId &&
    RECORD_ID.test(allowed.agentId) &&
    url.pathname === "/agents" &&
    url.searchParams.get("a") === allowed.agentId
  ) {
    return path;
  }
  if (allowed.toolKey && TOOL_KEY.test(allowed.toolKey) && url.pathname === "/tools" && url.searchParams.get("t") === allowed.toolKey) {
    return path;
  }
  return null;
}

/** Child MCP tool ids start with the instance id. */
export function oauthInstanceKey(key: string): string {
  const match = /^(t[0-9a-f]{20})_/.exec(key);
  return match?.[1] ?? key;
}
