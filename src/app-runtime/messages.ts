export const INTX_CALL = "intx.call";
export const INTX_REPLY = "intx.reply";
export const INTX_THEME = "intx.theme";
export const INTX_FIT = "intx.fit";
export const INTX_SIZE = "intx.size";
export const INTX_SET_INPUT = "intx.set-input";
export const MAX_INTERFACE_FRAME_HEIGHT = 8000;
export const MAX_SET_INPUT_FIELDS = 16;
export const MAX_SET_INPUT_KEY = 64;
export const MAX_SET_INPUT_STRING = 500;
export const INTX_CALL_TOOL = "tool";
export const INTX_CALL_AGENT = "agent";
export const INTX_CALL_AGENT_DB = "agent-db";
export const INTX_CALL_AGENT_FILES = "agent-files";
export const INTX_CALL_WORKFLOW = "workflow";
export const INTX_CALL_ACTIVITY = "activity";
export const INTX_CALL_CONNECTION = "connection";
export const INTX_CALL_CONNECT = "connect";
export const INTX_CALL_DISCONNECT = "disconnect";
export const INTX_CALL_OPEN_EXTERNAL = "open-external";
export const MAX_OPEN_EXTERNAL_URL = 2048;

export type InterfaceCallMessage = {
  type: typeof INTX_CALL;
  id: string;
  kind:
    | typeof INTX_CALL_TOOL
    | typeof INTX_CALL_AGENT
    | typeof INTX_CALL_AGENT_DB
    | typeof INTX_CALL_AGENT_FILES
    | typeof INTX_CALL_WORKFLOW
    | typeof INTX_CALL_ACTIVITY
    | typeof INTX_CALL_CONNECTION
    | typeof INTX_CALL_CONNECT
    | typeof INTX_CALL_DISCONNECT
    | typeof INTX_CALL_OPEN_EXTERNAL;
  name?: string;
  args?: Record<string, unknown>;
  agentId?: string;
  workflowId?: string;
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

/** Frame asks the parent shell to update shared page input / URL params. */
export type InterfaceSetInputMessage = {
  type: typeof INTX_SET_INPUT;
  input: Record<string, string | number | boolean | null>;
};

export function isInterfaceCallMessage(value: unknown): value is InterfaceCallMessage {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<InterfaceCallMessage>;
  if (data.type !== INTX_CALL || typeof data.id !== "string" || data.id.length < 1 || data.id.length > 80) {
    return false;
  }
  switch (data.kind) {
    case INTX_CALL_TOOL:
    case INTX_CALL_AGENT:
    case INTX_CALL_AGENT_DB:
    case INTX_CALL_AGENT_FILES:
    case INTX_CALL_WORKFLOW:
    case INTX_CALL_ACTIVITY:
    case INTX_CALL_CONNECTION:
    case INTX_CALL_CONNECT:
    case INTX_CALL_DISCONNECT:
      return true;
    case INTX_CALL_OPEN_EXTERNAL:
      return readOpenExternalInput(data.input) !== null;
    default:
      return false;
  }
}

function readOpenExternalInput(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const input = value.trim();
  if (input.length < 1 || input.length > MAX_OPEN_EXTERNAL_URL) return null;
  return input;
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

/** Parent URL / intx.input patch from a sandboxed frame, or null when the message is something else. */
export function readSetInputMessage(value: unknown): InterfaceSetInputMessage | null {
  if (!value || typeof value !== "object") return null;
  const data = value as { type?: unknown; input?: unknown };
  if (data.type !== INTX_SET_INPUT || !data.input || typeof data.input !== "object" || Array.isArray(data.input)) {
    return null;
  }
  const input: Record<string, string | number | boolean | null> = {};
  const entries = Object.entries(data.input as Record<string, unknown>);
  if (entries.length > MAX_SET_INPUT_FIELDS) return null;
  for (const [rawKey, rawValue] of entries) {
    if (typeof rawKey !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(rawKey) || rawKey.length > MAX_SET_INPUT_KEY) {
      return null;
    }
    if (rawValue === null) {
      input[rawKey] = null;
      continue;
    }
    if (typeof rawValue === "boolean" || typeof rawValue === "number") {
      if (typeof rawValue === "number" && !Number.isFinite(rawValue)) return null;
      input[rawKey] = rawValue;
      continue;
    }
    if (typeof rawValue === "string") {
      if (rawValue.length > MAX_SET_INPUT_STRING) return null;
      input[rawKey] = rawValue;
      continue;
    }
    return null;
  }
  return { type: INTX_SET_INPUT, input };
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

export const INTX_PICK = "intx.pick";
export const INTX_PICKED = "intx.picked";
export const INTX_PICK_FOCUS = "intx.pick-focus";
export const MAX_PICKED_PARTS = 8;
export const MAX_PICKED_TEXT = 120;

export type PickedPart = {
  component: string;
  tag: string;
  text: string;
  label: string;
  /** `start:end` offsets into the saved source, stamped onto the preview at compile time. */
  src?: string;
};

/** Parent turns the preview picker on or off. Null when the message is something else. */
export function readPickToggle(value: unknown): boolean | null {
  if (!value || typeof value !== "object") return null;
  const data = value as { type?: unknown; on?: unknown };
  if (data.type !== INTX_PICK || typeof data.on !== "boolean") return null;
  return data.on;
}

/** Parent asks the frame to highlight an ancestor of the last click. */
export function readPickFocus(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const data = value as { type?: unknown; index?: unknown };
  if (data.type !== INTX_PICK_FOCUS || typeof data.index !== "number" || !Number.isInteger(data.index)) return null;
  if (data.index < 0 || data.index >= MAX_PICKED_PARTS) return null;
  return data.index;
}

/** The component chain posted by a frame click, or null when the message is not that. */
export function readPickedParts(value: unknown): PickedPart[] | null {
  if (!value || typeof value !== "object") return null;
  const data = value as { type?: unknown; parts?: unknown };
  if (data.type !== INTX_PICKED || !Array.isArray(data.parts)) return null;
  if (data.parts.length < 1 || data.parts.length > MAX_PICKED_PARTS) return null;
  const parts: PickedPart[] = [];
  for (const item of data.parts) {
    const part = readPickedPart(item);
    if (!part) return null;
    parts.push(part);
  }
  return parts;
}

function readPickedPart(value: unknown): PickedPart | null {
  if (!value || typeof value !== "object") return null;
  const data = value as { component?: unknown; tag?: unknown; text?: unknown; label?: unknown; src?: unknown };
  const component = readPickedName(data.component);
  if (!component) return null;
  return {
    component,
    tag: readPickedTag(data.tag),
    text: readPickedText(data.text),
    label: readPickedText(data.label),
    src: readSourceMark(data.src),
  };
}

function readSourceMark(value: unknown): string {
  if (typeof value !== "string" || !/^\d{1,8}:\d{1,8}$/.test(value)) return "";
  const [startText, endText] = value.split(":");
  const start = Number(startText);
  const end = Number(endText);
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start || end - start > 100_000) return "";
  return value;
}

function readPickedName(value: unknown): string {
  if (typeof value !== "string") return "";
  const name = value.trim();
  if (!/^[A-Za-z][A-Za-z0-9_$.]*$/.test(name) || name.length > 60) return "";
  if (name === "InterfaceBoundary" || name === "render") return "";
  return name;
}

function readPickedTag(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  const tag = value.trim();
  if (!/^[a-z][a-z0-9]{0,23}$/.test(tag)) return "";
  return tag;
}

function readPickedText(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > MAX_PICKED_TEXT ? text.slice(0, MAX_PICKED_TEXT) : text;
}
