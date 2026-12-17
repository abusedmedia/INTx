import { Center, Loader, SegmentedControl, Text } from "@mantine/core";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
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

export function AgentInterface({
  agentId,
  title,
  owner,
  onError,
}: {
  agentId: string;
  title: string;
  owner: boolean;
  onError: (message: string) => void;
}) {
  const { accent } = useAccent();
  const extension = useExtension();
  const [body, setBody] = useState<InterfaceBody | null>(null);
  const [stage, setStage] = useState<"preview" | "source" | "history">("preview");

  const load = useCallback(async () => {
    try {
      const result = await api<{ interface: InterfaceBody | null }>(`/api/agents/${agentId}/interface`);
      setBody(result.interface);
    } catch (error) {
      onError(messageOf(error));
    }
  }, [agentId, onError]);

  useEffect(() => {
    setStage("preview");
    void load();
  }, [load]);

  async function saveSource(source: string) {
    if (!body) return;
    await api(`/api/agents/${agentId}/interface`, {
      method: "PATCH",
      body: JSON.stringify({ source }),
    });
    setStage("preview");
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
      setStage("preview");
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
  const origin = extension.origin ?? window.location.origin;
  const frame = interfaceFrameDoc(body.app, origin, accent);
  return (
    <div className="intx-agent-interface">
      {owner ? (
        <div className="intx-interface-stage-bar">
          <SegmentedControl
            size="xs"
            value={stage === "source" && locked ? "preview" : stage}
            onChange={(value) => setStage(value === "source" || value === "history" ? value : "preview")}
            data={[
              { value: "preview", label: "Preview" },
              ...(locked ? [] : [{ value: "source", label: "Source" }]),
              { value: "history", label: "History" },
            ]}
          />
        </div>
      ) : null}
      {stage === "source" && owner && !locked ? (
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
      ) : stage === "history" && owner ? (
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
