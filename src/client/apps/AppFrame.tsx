import { useEffect, useRef, useState } from "react";
import { safeBrowserUrl } from "../../tools/mcp/oauth";
import { api, messageOf } from "../api";
import {
  INTX_CALL_ACTIVITY,
  INTX_CALL_CONNECT,
  INTX_CALL_CONNECTION,
  INTX_CALL_DISCONNECT,
  INTX_CALL_OPEN_EXTERNAL,
  INTX_FIT,
  INTX_PICK,
  INTX_PICK_FOCUS,
  INTX_REPLY,
  INTX_THEME,
  isInterfaceCallMessage,
  readAppFrameHeight,
  readPickedParts,
  readSetInputMessage,
  type PickedPart,
} from "../../app-runtime/messages";
import {
  INTERFACE_FRAME_SANDBOX,
  interfaceAppDoc,
  interfaceSrcDoc,
  type InterfaceTokens,
} from "../../worker/apps/app-source";
import { useAccent } from "../theme/AccentProvider";

export function readAppTokens(): InterfaceTokens {
  const style = getComputedStyle(document.documentElement);
  const pick = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    font: pick("--mantine-font-family", "sans-serif"),
    text: pick("--mantine-color-text", "#212529"),
    muted: pick("--mantine-color-dimmed", "#868e96"),
    surface: pick("--mantine-color-body", "#ffffff"),
    accent: pick("--mantine-primary-color-filled", "#228be6"),
    border: pick("--mantine-color-gray-3", "#dee2e6"),
    radius: pick("--mantine-radius-md", "0"),
  };
}

export function interfaceFrameDoc(
  record: { compiled: string; html: string; css: string; js: string },
  origin: string,
  accent: string,
  input?: Record<string, unknown> | null,
): { doc: string; theme: boolean } | null {
  if (record.compiled) {
    const doc = interfaceAppDoc(record.compiled, origin, accent, input);
    return doc ? { doc, theme: true } : null;
  }
  if (record.html || record.css) {
    return {
      doc: interfaceSrcDoc(
        { html: record.html, css: record.css, js: record.js },
        readAppTokens(),
      ),
      theme: false,
    };
  }
  return null;
}

async function answerConnection(
  kind: typeof INTX_CALL_CONNECTION | typeof INTX_CALL_CONNECT | typeof INTX_CALL_DISCONNECT,
  toolKey: string,
  appId: string,
  source: "apps" | "chat" | "public",
): Promise<{ result: string } | { error: string }> {
  if (source === "public") {
    if (kind === INTX_CALL_CONNECTION) {
      return {
        result: JSON.stringify({
          mode: "personal",
          connected: false,
          usingSecret: false,
          canConnect: false,
          connectedBy: null,
          name: "",
          toolKey,
        }),
      };
    }
    return { error: "Sign in to connect this account." };
  }
  const params = new URLSearchParams(window.location.search);
  const payload = {
    appId,
    agentId: params.get("a") ?? "",
    returnPath: `${window.location.pathname}${window.location.search}`,
  };
  try {
    if (kind === INTX_CALL_CONNECTION) {
      const query = new URLSearchParams({ appId, agentId: payload.agentId });
      const body = await api<Record<string, unknown>>(`/api/connection/${toolKey}?${query.toString()}`);
      return { result: JSON.stringify(body) };
    }
    if (kind === INTX_CALL_DISCONNECT) {
      await api(`/api/connection/${toolKey}`, { method: "DELETE", body: JSON.stringify(payload) });
      return { result: "ok" };
    }
    const body = await api<{ url: string }>(`/api/connection/${toolKey}`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const url = safeBrowserUrl(body.url);
    if (!url) return { error: "The sign-in link could not be opened." };
    window.location.assign(url);
    return { result: "ok" };
  } catch (err) {
    return { error: messageOf(err) };
  }
}

export function AppFrame({
  appId,
  title,
  doc,
  className,
  frameKey,
  notifyTheme = false,
  fitContent = false,
  callsPath,
  activitySource = "apps",
  enablePick = false,
  picking = false,
  pickFocus = null,
  onPicked,
  onSetInput,
}: {
  appId: string;
  title: string;
  doc: string;
  className?: string;
  frameKey?: string;
  notifyTheme?: boolean;
  fitContent?: boolean;
  callsPath?: string;
  activitySource?: "apps" | "chat" | "public";
  enablePick?: boolean;
  picking?: boolean;
  pickFocus?: number | null;
  onPicked?: (parts: PickedPart[]) => void;
  onSetInput?: (input: Record<string, string | number | boolean | null>) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const appIdRef = useRef(appId);
  const callsPathRef = useRef(callsPath);
  const activitySourceRef = useRef(activitySource);
  const fitRef = useRef(fitContent);
  const enablePickRef = useRef(enablePick);
  const pickingRef = useRef(picking);
  const pickFocusRef = useRef(pickFocus);
  const onPickedRef = useRef(onPicked);
  const onSetInputRef = useRef(onSetInput);
  const { accent } = useAccent();
  const [height, setHeight] = useState<number | null>(null);
  appIdRef.current = appId;
  callsPathRef.current = callsPath;
  activitySourceRef.current = activitySource;
  fitRef.current = fitContent;
  enablePickRef.current = enablePick;
  pickingRef.current = picking;
  pickFocusRef.current = pickFocus;
  onPickedRef.current = onPicked;
  onSetInputRef.current = onSetInput;

  function postPick(frame: Window) {
    if (!enablePickRef.current) return;
    frame.postMessage({ type: INTX_PICK, on: pickingRef.current }, "*");
    const focus = pickFocusRef.current;
    if (pickingRef.current && focus !== null) {
      frame.postMessage({ type: INTX_PICK_FOCUS, index: focus }, "*");
    }
  }

  useEffect(() => {
    setHeight(null);
  }, [doc, frameKey]);

  useEffect(() => {
    const frame = frameRef.current?.contentWindow;
    if (!frame || !enablePick) return;
    frame.postMessage({ type: INTX_PICK, on: picking }, "*");
    if (picking && pickFocus !== null) frame.postMessage({ type: INTX_PICK_FOCUS, index: pickFocus }, "*");
  }, [enablePick, picking, pickFocus, doc, frameKey]);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      // The sandboxed frame has an opaque origin, which the browser reports as "null".
      if (event.origin !== "null") return;
      const frame = frameRef.current?.contentWindow;
      if (!frame || event.source !== frame) return;
      const picked = readPickedParts(event.data);
      if (picked) {
        if (enablePickRef.current && pickingRef.current) onPickedRef.current?.(picked);
        return;
      }
      const setInput = readSetInputMessage(event.data);
      if (setInput) {
        onSetInputRef.current?.(setInput.input);
        return;
      }
      if (fitRef.current) {
        const next = readAppFrameHeight(event.data);
        if (next !== null) {
          setHeight((current) => (current === next ? current : next));
          return;
        }
      }
      if (!isInterfaceCallMessage(event.data)) return;
      const call = event.data;
      const target = frame;
      if (call.kind === INTX_CALL_CONNECTION || call.kind === INTX_CALL_CONNECT || call.kind === INTX_CALL_DISCONNECT) {
        const id = appIdRef.current;
        void answerConnection(call.kind, call.name ?? "", id, activitySourceRef.current).then(
          (result) => {
            if (frameRef.current?.contentWindow !== target) return;
            if ("error" in result) target.postMessage({ type: INTX_REPLY, id: call.id, error: result.error }, "*");
            else target.postMessage({ type: INTX_REPLY, id: call.id, result: result.result }, "*");
          },
        );
        return;
      }
      if (call.kind === INTX_CALL_OPEN_EXTERNAL) {
        const url = safeBrowserUrl(call.input ?? "");
        if (!url) {
          target.postMessage({ type: INTX_REPLY, id: call.id, error: "That link could not be opened." }, "*");
          return;
        }
        const opened = window.open(url, "_blank", "noopener,noreferrer");
        if (!opened) {
          target.postMessage({ type: INTX_REPLY, id: call.id, error: "The link could not be opened." }, "*");
          return;
        }
        target.postMessage({ type: INTX_REPLY, id: call.id, result: "ok" }, "*");
        return;
      }
      const id = appIdRef.current;
      const calls = callsPathRef.current ?? `/api/apps/${id}/calls`;
      const activity = calls.endsWith("/calls") ? `${calls.slice(0, -"calls".length)}activity` : `/api/apps/${id}/activity`;
      const path = call.kind === INTX_CALL_ACTIVITY ? activity : calls;
      const body =
        call.kind === INTX_CALL_ACTIVITY
          ? { name: call.name ?? "", source: activitySourceRef.current }
          : {
              kind: call.kind,
              name: call.name,
              args: call.args,
              agentId: call.agentId,
              workflowId: call.workflowId,
              input: call.input,
            };
      void api<{ result: string }>(path, {
        method: "POST",
        body: JSON.stringify(body),
      }).then(
        (body) => {
          if (frameRef.current?.contentWindow !== target) return;
          target.postMessage({ type: INTX_REPLY, id: call.id, result: body.result }, "*");
        },
        (err: unknown) => {
          if (frameRef.current?.contentWindow !== target) return;
          target.postMessage({ type: INTX_REPLY, id: call.id, error: messageOf(err) }, "*");
        },
      );
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <iframe
      ref={frameRef}
      key={frameKey}
      className={className}
      title={title}
      sandbox={INTERFACE_FRAME_SANDBOX}
      referrerPolicy="no-referrer"
      scrolling={fitContent ? "no" : undefined}
      srcDoc={doc}
      style={fitContent ? { height: height ?? 0 } : undefined}
      onLoad={() => {
        const frame = frameRef.current?.contentWindow;
        if (!frame) return;
        if (notifyTheme) frame.postMessage({ type: INTX_THEME, accent }, "*");
        if (fitContent) frame.postMessage({ type: INTX_FIT }, "*");
        postPick(frame);
      }}
    />
  );
}
