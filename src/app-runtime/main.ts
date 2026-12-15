import "@mantine/core/styles.css";
import "@mantine/dates/styles.css";
import * as MantineCore from "@mantine/core";
import * as MantineDates from "@mantine/dates";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import * as echarts from "echarts";
import EChartsReactImport from "echarts-for-react";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { DEFAULT_ACCENT, isAccentColor, type AccentColor } from "../accent.ts";
import { createIntxTheme } from "../client/theme/theme.ts";
import { SelectWidget } from "../widgets/select/SelectWidget.tsx";
import { SelectionWidget } from "../widgets/selection/SelectionWidget.tsx";
import { installAppPicker } from "./pick.ts";
import {
  INTX_CALL,
  INTX_CALL_ACTIVITY,
  INTX_CALL_CONNECT,
  INTX_CALL_CONNECTION,
  INTX_CALL_DISCONNECT,
  INTX_CALL_OPEN_EXTERNAL,
  INTX_CALL_AGENT,
  INTX_CALL_AGENT_DB,
  INTX_CALL_AGENT_FILES,
  INTX_CALL_TOOL,
  INTX_CALL_WORKFLOW,
  INTX_SET_INPUT,
  isAppReplyMessage,
  isInterfaceThemeMessage,
  type InterfaceCallMessage,
} from "./messages.ts";

dayjs.extend(customParseFormat);

const Mantine = { ...MantineDates, ...MantineCore };

function unwrapDefault<T>(value: T | { default: T }): T {
  if (value && typeof value === "object" && "default" in value) {
    const nested = (value as { default: unknown }).default;
    if (typeof nested === "function") return nested as T;
  }
  return value as T;
}

const ReactECharts = unwrapDefault(EChartsReactImport);

type RuntimeGlobals = typeof globalThis & {
  React: typeof React;
  Mantine: typeof Mantine;
  ECharts: typeof echarts;
  ReactECharts: typeof ReactECharts;
  intx: {
    readonly input: Record<string, unknown> | null;
    setInput: (values: Record<string, unknown>) => void;
    callTool: (name: string, args?: Record<string, unknown>) => Promise<string>;
    callAgent: (agentId: string, input: string) => Promise<string>;
    callAgentFiles: (
      agentId: string,
      nameOrPayload?: string | Record<string, unknown>,
      payload?: Record<string, unknown>,
    ) => Promise<string>;
    callAgentDb: (
      agentId: string,
      nameOrPayload?: string | Record<string, unknown>,
      payload?: Record<string, unknown>,
    ) => Promise<string>;
    activity: (name: string) => Promise<string>;
    connection: (name: string) => Promise<string>;
    connect: (name: string) => Promise<string>;
    disconnect: (name: string) => Promise<string>;
    openExternal: (url: string) => Promise<string>;
    callWorkflow: (workflowId: string, input?: Record<string, unknown>) => Promise<string>;
    Selection: typeof SelectionWidget;
    Select: typeof SelectWidget;
  };
  __INTX_INTERFACE__?: () => React.ReactNode;
  __INTX_MOUNT__?: () => void;
  __INTX_THEME__?: { accent?: string };
  __INTX_INPUT__?: unknown;
};

const runtime = globalThis as RuntimeGlobals;
const CALL_TIMEOUT_MS = 120_000;

type PendingCall = {
  resolve: (value: string) => void;
  reject: (error: Error) => void;
  timer: number;
};

const pending = new Map<string, PendingCall>();

type BoundaryProps = { children?: React.ReactNode };
type BoundaryState = { error: string };

class InterfaceBoundary extends React.Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: "" };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error: error instanceof Error ? error.message : "The app could not render." };
  }

  render() {
    if (this.state.error) return React.createElement("p", null, this.state.error);
    return this.props.children ?? null;
  }
}

function readAccent(): AccentColor {
  const value = runtime.__INTX_THEME__?.accent;
  return value && isAccentColor(value) ? value : DEFAULT_ACCENT;
}

let root: Root | null = null;
let rendered: { accent: AccentColor; component: unknown } | null = null;

function mount() {
  const Component = runtime.__INTX_INTERFACE__;
  if (typeof Component !== "function") return;
  const accent = readAccent();
  if (rendered && rendered.accent === accent && rendered.component === Component) return;
  const host = document.getElementById("root");
  if (!host) return;
  rendered = { accent, component: Component };
  root ??= createRoot(host);
  root.render(
    React.createElement(
      Mantine.MantineProvider,
      { theme: createIntxTheme(accent), defaultColorScheme: "light" },
      React.createElement(
        Mantine.DatesProvider,
        { settings: {} },
        React.createElement(InterfaceBoundary, null, React.createElement(Component)),
      ),
    ),
  );
}

function callParent(message: Omit<InterfaceCallMessage, "type" | "id">): Promise<string> {
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error("The call did not answer."));
    }, CALL_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    try {
      window.parent.postMessage({ type: INTX_CALL, id, ...message }, "*");
    } catch (error) {
      pending.delete(id);
      window.clearTimeout(timer);
      reject(error instanceof Error ? error : new Error("The call could not be sent."));
    }
  });
}

runtime.React = React;
runtime.Mantine = Mantine;
runtime.ECharts = echarts;
runtime.ReactECharts = ReactECharts;
function readInput(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function inputPatch(values: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const patch: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(values)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(key)) continue;
    if (value === null || value === undefined || value === "") {
      patch[key] = null;
      continue;
    }
    if (typeof value === "boolean" || typeof value === "number") {
      if (typeof value === "number" && !Number.isFinite(value)) continue;
      patch[key] = value;
      continue;
    }
    if (typeof value === "string") patch[key] = value;
  }
  return patch;
}

function applyLocalInput(patch: Record<string, string | number | boolean | null>): void {
  const current = readInput(runtime.__INTX_INPUT__) ?? {};
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === "") delete next[key];
    else next[key] = value;
  }
  runtime.__INTX_INPUT__ = Object.keys(next).length ? next : null;
}

runtime.intx = {
  get input() {
    return readInput(runtime.__INTX_INPUT__);
  },
  setInput(values) {
    if (!values || typeof values !== "object" || Array.isArray(values)) return;
    const patch = inputPatch(values);
    applyLocalInput(patch);
    try {
      window.parent.postMessage({ type: INTX_SET_INPUT, input: patch }, "*");
    } catch {
      // The sandbox may be detached; local intx.input still updated.
    }
  },
  callTool(name, args) {
    return callParent({ kind: INTX_CALL_TOOL, name, args: args ?? {} });
  },
  callAgent(agentId, input) {
    const text =
      typeof input === "string"
        ? input
        : input === undefined || input === null
          ? ""
          : JSON.stringify(input);
    return callParent({ kind: INTX_CALL_AGENT, agentId, input: text });
  },
  activity(name) {
    return callParent({ kind: INTX_CALL_ACTIVITY, name: typeof name === "string" ? name : "" });
  },
  connection(name) {
    return callParent({ kind: INTX_CALL_CONNECTION, name: typeof name === "string" ? name : "" });
  },
  connect(name) {
    return callParent({ kind: INTX_CALL_CONNECT, name: typeof name === "string" ? name : "" });
  },
  disconnect(name) {
    return callParent({ kind: INTX_CALL_DISCONNECT, name: typeof name === "string" ? name : "" });
  },
  openExternal(url) {
    return callParent({
      kind: INTX_CALL_OPEN_EXTERNAL,
      input: typeof url === "string" ? url.trim() : "",
    });
  },
  callAgentFiles(agentId, nameOrPayload, payload) {
    if (typeof nameOrPayload === "string") {
      return callParent({ kind: INTX_CALL_AGENT_FILES, agentId, name: nameOrPayload, args: payload ?? {} });
    }
    return callParent({
      kind: INTX_CALL_AGENT_FILES,
      agentId,
      args: (nameOrPayload ?? {}) as Record<string, unknown>,
    });
  },
  callAgentDb(agentId, nameOrPayload, payload) {
    if (typeof nameOrPayload === "string") {
      return callParent({ kind: INTX_CALL_AGENT_DB, agentId, name: nameOrPayload, args: payload ?? {} });
    }
    return callParent({
      kind: INTX_CALL_AGENT_DB,
      agentId,
      args: (nameOrPayload ?? {}) as Record<string, unknown>,
    });
  },
  callWorkflow(workflowId, input) {
    return callParent({
      kind: INTX_CALL_WORKFLOW,
      workflowId,
      args: input ?? {},
    });
  },
  Selection: SelectionWidget,
  Select: SelectWidget,
};
runtime.__INTX_MOUNT__ = mount;

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;
  if (isInterfaceThemeMessage(event.data)) {
    const accent = event.data.accent;
    if (!isAccentColor(accent)) return;
    runtime.__INTX_THEME__ = { accent };
    mount();
    return;
  }
  if (!isAppReplyMessage(event.data)) return;
  const wait = pending.get(event.data.id);
  if (!wait) return;
  pending.delete(event.data.id);
  window.clearTimeout(wait.timer);
  if (typeof event.data.error === "string" && event.data.error) wait.reject(new Error(event.data.error));
  else if (typeof event.data.result === "string") wait.resolve(event.data.result);
  else wait.reject(new Error("The call did not answer."));
});

installAppPicker(window, document);
