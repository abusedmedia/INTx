import { Center, Loader, SegmentedControl, Text } from "@mantine/core";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { AppFrame, interfaceFrameDoc } from "../apps/AppFrame";
import { AppVersions, type AppVersionPick } from "../apps/AppVersions";
import { api, messageOf } from "../api";
import { useExtension } from "../extension";
import { useAccent } from "../theme/AccentProvider";

const CodeToolEditor = lazy(() =>
  import("../tools/CodeToolEditor").then((mod) => ({ default: mod.CodeToolEditor })),
);

type InterfaceApp = {
  id: string;
  name: string;
  source: string;
  compiled: string;
  html: string;
  css: string;
  js: string;
  editingLocked: boolean;
  updatedAt: string;
};

type InterfaceBody = {
  app: InterfaceApp;
  versions: AppVersionPick[];
};

export type AgentInterfaceStage = "preview" | "source" | "history";

export type AgentInterfaceStatus = {
  present: boolean;
  locked: boolean;
  failed: boolean;
};

export function AgentInterfaceStageControl({
  stage,
  allowSource,
  onChange,
  fullWidth = false,
  size = "xs",
}: {
  stage: AgentInterfaceStage;
  allowSource: boolean;
  onChange: (stage: AgentInterfaceStage) => void;
  fullWidth?: boolean;
  size?: "xs" | "sm";
}) {
  return (
    <SegmentedControl
      fullWidth={fullWidth}
      size={size}
      value={stage === "source" && !allowSource ? "preview" : stage}
      onChange={(value) => onChange(value === "source" || value === "history" ? value : "preview")}
      aria-label="Interface view"
      data={[
        { value: "preview", label: "Preview" },
        ...(allowSource ? [{ value: "source", label: "Source" }] : []),
        { value: "history", label: "History" },
      ]}
    />
  );
}

export function AgentInterface({
  agentId,
  title,
  owner,
  stage,
  onStage,
  showToggle = false,
  onStatus,
  onError,
}: {
  agentId: string;
  title: string;
  owner: boolean;
  stage: AgentInterfaceStage;
  onStage?: (stage: AgentInterfaceStage) => void;
  showToggle?: boolean;
  onStatus?: (status: AgentInterfaceStatus) => void;
  onError: (message: string) => void;
}) {
  const { accent } = useAccent();
  const extension = useExtension();
  const [body, setBody] = useState<InterfaceBody | null>(null);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;

  const load = useCallback(async () => {
    try {
      const result = await api<{ interface: InterfaceBody | null }>(`/api/agents/${agentId}/interface`);
      setBody(result.interface);
      onStatusRef.current?.({
        present: result.interface != null,
        locked: result.interface?.app.editingLocked === true,
        failed: false,
      });
    } catch (error) {
      onStatusRef.current?.({ present: false, locked: true, failed: true });
      onError(messageOf(error));
    }
  }, [agentId, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveSource(source: string) {
    if (!body) return;
    await api(`/api/agents/${agentId}/interface`, {
      method: "PATCH",
      body: JSON.stringify({ source }),
    });
    onStage?.("preview");
    await load();
  }

  async function restore(versionId: string) {
    if (!body) return;
    try {
      const next = await api<{ interface: InterfaceBody }>(
        `/api/agents/${agentId}/interface/versions/${versionId}/restore`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setBody(next.interface);
      onStage?.("preview");
    } catch (error) {
      onError(messageOf(error));
    }
  }

  if (!body) {
    return (
      <Text size="sm" c="dimmed" p="md">
        This agent has no interface.
      </Text>
    );
  }

  const locked = body.app.editingLocked;
  const shown: AgentInterfaceStage = owner && !(locked && stage === "source") ? stage : "preview";
  const origin = extension.origin ?? window.location.origin;
  const frame = interfaceFrameDoc(body.app, origin, accent);
  return (
    <div className="intx-agent-interface">
      {showToggle && owner ? (
        <div className="intx-interface-stage-bar">
          <AgentInterfaceStageControl stage={shown} allowSource={!locked} onChange={(next) => onStage?.(next)} />
        </div>
      ) : null}
      {shown === "source" && owner && !locked ? (
        <Suspense
          fallback={
            <Center className="intx-code-editor-frame">
              <Loader size="sm" />
            </Center>
          }
        >
          <CodeToolEditor
            key={body.app.id}
            sourceKey={body.app.id}
            code={body.app.source}
            editing
            locked={false}
            note="Save compiles the source and updates the page."
            onSave={saveSource}
          />
        </Suspense>
      ) : shown === "history" && owner ? (
        <div className="intx-interface-history">
          <AppVersions
            versions={body.versions}
            disabled={locked}
            emptyLabel="Versions appear here after the source is saved."
            onSelect={(versionId) => void restore(versionId)}
          />
        </div>
      ) : frame ? (
        <AppFrame
          appId={body.app.id}
          title={title}
          doc={frame.doc}
          className="intx-interface-frame"
          frameKey={body.app.updatedAt}
          notifyTheme={frame.theme}
        />
      ) : (
        <Text size="sm" c="dimmed" p="md">
          The page appears here after the source is saved.
        </Text>
      )}
    </div>
  );
}
