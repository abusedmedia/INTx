export const INTX_CALL = "intx.call";
export const INTX_REPLY = "intx.reply";
export const INTX_THEME = "intx.theme";
export const INTX_FIT = "intx.fit";
export const INTX_SIZE = "intx.size";
export const MAX_INTERFACE_FRAME_HEIGHT = 8000;
export const INTX_CALL_TOOL = "tool";
export const INTX_CALL_AGENT = "agent";
export const INTX_CALL_AGENT_DB = "agent-db";
export const INTX_CALL_ACTIVITY = "activity";

export type InterfaceCallMessage = {
  type: typeof INTX_CALL;
  id: string;
  kind: typeof INTX_CALL_TOOL | typeof INTX_CALL_AGENT | typeof INTX_CALL_AGENT_DB | typeof INTX_CALL_ACTIVITY;
  name?: string;
  args?: Record<string, unknown>;
  agentId?: string;
  input?: string;
};

export type AppReplyMessage = {
  type: typeof INTX_REPLY;
  id: string;
  result?: string;
  error?: string;
};

export type InterfaceThemeMessage = {
  type: typeof INTX_THEME;
  accent: string;
};

export function isInterfaceCallMessage(value: unknown): value is InterfaceCallMessage {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<InterfaceCallMessage>;
  return (
    data.type === INTX_CALL &&
    typeof data.id === "string" &&
    data.id.length > 0 &&
    data.id.length <= 80 &&
    (data.kind === INTX_CALL_TOOL ||
      data.kind === INTX_CALL_AGENT ||
      data.kind === INTX_CALL_AGENT_DB ||
      data.kind === INTX_CALL_ACTIVITY)
  );
}

export function isAppReplyMessage(value: unknown): value is AppReplyMessage {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<AppReplyMessage>;
  return data.type === INTX_REPLY && typeof data.id === "string";
}

export function isInterfaceThemeMessage(value: unknown): value is InterfaceThemeMessage {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<InterfaceThemeMessage>;
  return data.type === INTX_THEME && typeof data.accent === "string";
}

/** Pixel height posted by a frame that was asked to fit its content, or null. */
export function readAppFrameHeight(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const data = value as { type?: unknown; height?: unknown };
  if (data.type !== INTX_SIZE || typeof data.height !== "number" || !Number.isFinite(data.height) || data.height < 0) {
    return null;
  }
  return Math.min(MAX_INTERFACE_FRAME_HEIGHT, Math.ceil(data.height));
}
