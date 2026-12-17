import { ActionIcon, Alert, Box, Center, Loader, Stack, Tabs, Text } from "@mantine/core";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { BRIDGE_PLUGIN_KEY } from "../../tools/bridge/key";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key";
import { OAUTH_RETURN } from "../../tools/mcp/oauth";
import { api, messageOf, wasAborted } from "../api";
import { readAppLocation, updateAppSearch } from "../extension-context";
import { ChatPanel, type ChatMessage } from "../chat/ChatPanel";
import type { AppSection } from "../sections";
import { EmptyBody } from "../shell/EmptyBody";
import { InterfaceWorkspace } from "../shell/InterfaceWorkspace";
import { IntxShell, type ToolListKind } from "../shell/IntxShell";
import { sidebarFolderNames } from "../shell/sidebar-list";
import type { SidebarPlacementValue } from "../shell/SidebarPlacement";
import { ConnectionPanel } from "./ConnectionPanel";
import { InstanceSettings, type InstanceField, type InstanceValues } from "./InstanceSettings";
import { McpServerTools, McpToolTest } from "./McpTools";
import { PrivateToolSettings, ToolSettings } from "./ToolSettings";
import { ToolPresets } from "./ToolPresets";
import { PresetToolTest, ToolTest } from "./ToolTest";
import { ToolTriggers } from "./ToolTriggers";
import { ImportModal } from "../transfer/ImportModal";

const CodeToolEditor = lazy(() => import("./CodeToolEditor").then((mod) => ({ default: mod.CodeToolEditor })));

type User = { email: string; name: string };
type AdminTool = {
  key: string;
  name: string;
  description: string;
  parameters: {
    type: string;
    properties: Record<string, { type: string; description?: string; enum?: readonly string[] }>;
    required: string[];
  };
  code: string;
  enabled: boolean;
  mcpEnabled: boolean;
  crafted: boolean;
  instance: boolean;
  presetCapable?: boolean;
  pluginKey: string | null;
  pluginName: string | null;
  settings: InstanceValues | null;
  fields: InstanceField[] | null;
  secrets: string[];
  folder?: string;
  starred?: boolean;
  cacheEnabled?: boolean;
  cacheTtlSeconds?: number;
  createdAt: string;
  private: boolean;
};

function toolKind(tool: AdminTool): ToolListKind | null {
  if (tool.pluginKey === "http_request") return "api";
  if (tool.pluginKey === "postgres") return "pg";
  if (tool.pluginKey === MCP_PLUGIN_KEY) return "mcp";
  if (tool.pluginKey === "dropbox") return "dropbox";
  if (tool.pluginKey === "drive") return "drive";
  if (tool.pluginKey === "sheets") return "sheets";
  if (tool.pluginKey === "docs") return "docs";
  if (tool.pluginKey === "gmail") return "gmail";
  if (tool.pluginKey === "trello") return "trello";
  if (tool.pluginKey === "hubspot") return "hubspot";
  if (tool.pluginKey === "browser") return "browser";
  if (tool.pluginKey === "artifacts") return "artifacts";
  if (tool.pluginKey === BRIDGE_PLUGIN_KEY) return "bridge";
  if (tool.crafted) return "code";
  return null;
}

type ToolTurnBody = {
  tool: AdminTool;
  messages: ChatMessage[];
  tools: AdminTool[];
};

export function ToolsPage({
  user,
  admin,
  sections,
  editing,
  workerLoaders,
  browserRun,
  artifactsEnabled,
}: {
  user: User;
  admin: boolean;
  sections: AppSection[];
  editing: boolean;
  workerLoaders: boolean;
  browserRun: boolean;
  artifactsEnabled: boolean;
}) {
  const [tools, setTools] = useState<AdminTool[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [messagesByKey, setMessagesByKey] = useState<Record<string, ChatMessage[]>>({});
  const [runningByKey, setRunningByKey] = useState<Record<string, boolean>>({});
  const [toolBusy, setToolBusy] = useState<string | null>(null);
  const [loadingChat, setLoadingChat] = useState(false);
  const [asideOpen, setAsideOpen] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [oauthNote, setOauthNote] = useState<string | null>(null);
  const [presetsReload, setPresetsReload] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const creating = useRef(false);
  const selectedKeyRef = useRef(selectedKey);
  const runningRef = useRef(runningByKey);
  const messagesRef = useRef(messagesByKey);
  const submitAbort = useRef<AbortController | null>(null);
  const skipLoad = useRef<string | null>(null);
  const appliedOauth = useRef(false);
  selectedKeyRef.current = selectedKey;
  messagesRef.current = messagesByKey;

  function setRunning(key: string, running: boolean) {
    const next = { ...runningRef.current, [key]: running };
    runningRef.current = next;
    setRunningByKey(next);
  }

  function applyTurn(key: string, body: ToolTurnBody) {
    setTools(body.tools);
    setMessagesByKey((current) => ({ ...current, [key]: body.messages }));
  }

  useEffect(() => {
    api<{ tools: AdminTool[] }>("/api/admin/tools")
      .then((body) => {
        setTools(body.tools);
      })
      .catch((err: unknown) => setError(messageOf(err)))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (!loaded) return;
    setSelectedKey((current) => {
      if (current && tools.some((tool) => tool.key === current)) return current;
      return tools.length === 1 ? tools[0].key : null;
    });
  }, [loaded, tools]);

  useEffect(() => {
    if (!loaded || appliedOauth.current) return;
    const params = new URLSearchParams(readAppLocation().search);
    const oauth = params.get("oauth");
    const tool = params.get("t");
    if (!oauth && !tool) {
      appliedOauth.current = true;
      return;
    }
    if (oauth && OAUTH_RETURN[oauth]) {
      const detail = params.get("oauth_detail")?.trim() ?? "";
      setOauthNote(detail ? `${OAUTH_RETURN[oauth]} ${detail}` : OAUTH_RETURN[oauth]);
    }
    if (tool && /^[a-z][a-z0-9_]{0,63}$/.test(tool) && tools.some((item) => item.key === tool)) {
      setSelectedKey(tool);
    }
    appliedOauth.current = true;
    updateAppSearch("/tools", (url) => {
      url.searchParams.delete("oauth");
      url.searchParams.delete("oauth_detail");
      url.searchParams.delete("t");
    });
  }, [loaded, tools]);

  useEffect(() => {
    if (!selectedKey) {
      setLoadingChat(false);
      return;
    }
    const key = selectedKey;
    if (skipLoad.current === key) {
      skipLoad.current = null;
      setLoadingChat(false);
      return;
    }
    if (runningRef.current[key]) {
      setLoadingChat(false);
      return;
    }
    let cancelled = false;
    setLoadingChat(!messagesRef.current[key]);
    setError(null);
    api<ToolTurnBody>(`/api/admin/tools/${key}`)
      .then((body) => {
        if (cancelled || runningRef.current[key]) return;
        applyTurn(key, body);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(messageOf(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingChat(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedKey]);

  async function onToggleTool(tool: AdminTool, enabled: boolean) {
    setError(null);
    setToolBusy(tool.key);
    setTools((current) => current.map((item) => (item.key === tool.key ? { ...item, enabled } : item)));
    try {
      const body = await api<{ tools: AdminTool[] }>("/api/admin/tools", {
        method: "PUT",
        body: JSON.stringify({ key: tool.key, enabled }),
      });
      setTools(body.tools);
    } catch (err) {
      setTools((current) => current.map((item) => (item.key === tool.key ? { ...item, enabled: tool.enabled } : item)));
      setError(messageOf(err));
    } finally {
      setToolBusy(null);
    }
  }

  async function onNewInstance(plugin: string) {
    if (creating.current) return;
    creating.current = true;
    setError(null);
    try {
      const body = await api<{ tool: AdminTool; tools: AdminTool[] }>("/api/admin/tools", {
        method: "POST",
        body: JSON.stringify({ plugin }),
      });
      setTools(body.tools);
      setSelectedKey(body.tool.key);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      creating.current = false;
    }
  }

  async function onNewTool() {
    if (creating.current) return;
    creating.current = true;
    setError(null);
    try {
      const body = await api<ToolTurnBody>("/api/admin/tools", {
        method: "POST",
        body: JSON.stringify({}),
      });
      skipLoad.current = body.tool.key;
      applyTurn(body.tool.key, body);
      setSelectedKey(body.tool.key);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      creating.current = false;
    }
  }

  async function onSaveSettings(
    key: string,
    settings: {
      name: string;
      description: string;
      settings?: InstanceValues;
      secrets?: string[];
      cacheEnabled?: boolean;
      cacheTtlSeconds?: number;
    },
  ) {
    const body = await api<{ tool: AdminTool }>(`/api/admin/tools/${key}`, {
      method: "PATCH",
      body: JSON.stringify(settings),
    });
    setTools((current) => current.map((item) => (item.key === key ? body.tool : item)));
    if (body.tool.key === key) return;
    setMessagesByKey((current) => {
      const next = { ...current, [body.tool.key]: current[key] ?? [] };
      delete next[key];
      return next;
    });
    if (key in runningRef.current) {
      const next = { ...runningRef.current, [body.tool.key]: runningRef.current[key] };
      delete next[key];
      runningRef.current = next;
      setRunningByKey(next);
    }
    setSelectedKey(body.tool.key);
  }

  async function onPlacement(key: string, placement: SidebarPlacementValue) {
    const body = await api<{ tool: AdminTool }>(`/api/admin/tools/${key}`, {
      method: "PATCH",
      body: JSON.stringify(placement),
    });
    setTools((current) => current.map((item) => (item.key === key ? body.tool : item)));
  }

  async function onSaveCode(key: string, code: string) {
    const body = await api<{ tool: AdminTool }>(`/api/admin/tools/${key}`, {
      method: "PATCH",
      body: JSON.stringify({ code }),
    });
    setTools((current) => current.map((item) => (item.key === key ? body.tool : item)));
  }

  async function onDelete(tool: AdminTool) {
    const body = await api<{ tools: AdminTool[] }>(`/api/admin/tools/${tool.key}`, { method: "DELETE" });
    setTools(body.tools);
    setMessagesByKey((current) => {
      const next = { ...current };
      delete next[tool.key];
      return next;
    });
    if (selectedKeyRef.current === tool.key) setSelectedKey(null);
  }

  async function onEdit(messageId: string, content: string) {
    const key = selectedKeyRef.current;
    const trimmed = content.trim();
    if (!key || !trimmed) {
      const message = "The message could not be sent.";
      setError(message);
      throw new Error(message);
    }
    if (runningRef.current[key]) {
      const message = "This tool is already running.";
      setError(message);
      throw new Error(message);
    }
    setRunning(key, true);
    setError(null);
    const previous = messagesRef.current[key] ?? [];
    const index = previous.findIndex((message) => message.id === messageId);
    const optimistic: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: "user",
      content: trimmed,
      createdAt: new Date().toISOString(),
    };
    setMessagesByKey((current) => ({
      ...current,
      [key]: [...(index < 0 ? previous : previous.slice(0, index)), optimistic],
    }));
    try {
      const controller = new AbortController();
      submitAbort.current = controller;
      const body = await api<ToolTurnBody>(`/api/admin/tools/${key}/messages`, {
        method: "POST",
        body: JSON.stringify({ content: trimmed, messageId }),
        signal: controller.signal,
      });
      applyTurn(key, body);
    } catch (err) {
      if (wasAborted(err)) {
        try {
          const body = await api<ToolTurnBody>(`/api/admin/tools/${key}`);
          applyTurn(key, body);
        } catch {
          setMessagesByKey((current) => ({ ...current, [key]: previous }));
        }
        return;
      }
      try {
        const body = await api<ToolTurnBody>(`/api/admin/tools/${key}`);
        applyTurn(key, body);
      } catch {
        setMessagesByKey((current) => ({ ...current, [key]: previous }));
      }
      if (selectedKeyRef.current === key) setError(messageOf(err));
      throw err;
    } finally {
      setRunning(key, false);
    }
  }

  async function onSend(content: string) {
    const key = selectedKeyRef.current;
    if (!key || runningRef.current[key]) return;
    setRunning(key, true);
    setError(null);
    const optimistic: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: "user",
      content,
      createdAt: new Date().toISOString(),
    };
    setMessagesByKey((current) => ({
      ...current,
      [key]: [...(current[key] ?? []), optimistic],
    }));
    try {
      const controller = new AbortController();
      submitAbort.current = controller;
      const body = await api<ToolTurnBody>(`/api/admin/tools/${key}/messages`, {
        method: "POST",
        body: JSON.stringify({ content }),
        signal: controller.signal,
      });
      applyTurn(key, body);
    } catch (err) {
      if (wasAborted(err)) {
        try {
          const body = await api<ToolTurnBody>(`/api/admin/tools/${key}`);
          applyTurn(key, body);
        } catch {
          setMessagesByKey((current) => ({
            ...current,
            [key]: (current[key] ?? []).filter((message) => message.id !== optimistic.id),
          }));
        }
        return;
      }
      setMessagesByKey((current) => ({
        ...current,
        [key]: (current[key] ?? []).filter((message) => message.id !== optimistic.id),
      }));
      if (selectedKeyRef.current !== key) return;
      setError(messageOf(err));
      throw err;
    } finally {
      setRunning(key, false);
    }
  }

  const selected = tools.find((tool) => tool.key === selectedKey) ?? null;
  const hasCode = Boolean(selected && selected.code.trim().length > 0);
  const mcpServer = selected?.pluginKey === MCP_PLUGIN_KEY && Boolean(selected.pluginName);
  const mcpReload = mcpServer ? `${selected.key}:${JSON.stringify(selected.settings)}` : "";
  const showCodeTools = workerLoaders;
  const showTransform = workerLoaders;
  const showBuild = Boolean(selected && !selected.private && editing && (selected.crafted ? showCodeTools : showTransform));

  return (
    <>
    <IntxShell
      user={user}
      admin={admin}
      sections={sections}
      section="tools"
      tools={tools.map((tool) => ({
        key: tool.key,
        name: tool.name,
        createdAt: tool.createdAt,
        folder: tool.folder,
        starred: tool.starred,
        enabled: tool.enabled,
        running: runningByKey[tool.key] === true,
        kind: toolKind(tool),
      }))}
      loadingTools={!loaded}
      selectedToolKey={selectedKey}
      onSelectTool={setSelectedKey}
      onNewTool={() => void onNewTool()}
      onNewInstance={(plugin) => void onNewInstance(plugin)}
      editing={editing}
      workerLoaders={workerLoaders}
      browserRun={browserRun}
      artifactsEnabled={artifactsEnabled}
      onImport={() => setImportOpen(true)}
    >
      <Box className={`intx-page ${selected ? "intx-page--interface" : "intx-page--empty"}`}>
        {error ? (
          <Alert color="red" title="Something went wrong" m="sm">
            {error}
          </Alert>
        ) : null}
        {oauthNote ? (
          <Alert color="red" title="Sign-in" m="sm" withCloseButton onClose={() => setOauthNote(null)}>
            {oauthNote}
          </Alert>
        ) : null}
        {!loaded ? (
          <Center className="intx-empty-body">
            <Loader size="sm" />
          </Center>
        ) : selected ? (
          <InterfaceWorkspace
            asideOpen={asideOpen}
            onToggleAside={() => setAsideOpen((open) => !open)}
            aside={
              <Tabs
                key={`${selected.key}:${editing ? "edit" : "open"}:${selected.private ? "private" : "instance"}:${showBuild ? "build" : "nobuild"}`}
                defaultValue={
                  selected.private || (selected.crafted && !showCodeTools)
                    ? "settings"
                    : showBuild && selected.crafted
                      ? "build"
                      : "test"
                }
                keepMounted
                keepMountedMode="display-none"
                className="intx-interface-tabs"
              >
                <div className="intx-interface-aside-bar">
                  <Tabs.List>
                    {showBuild ? <Tabs.Tab value="build">Build</Tabs.Tab> : null}
                    {selected.private || (selected.crafted && !showCodeTools) ? null : (
                      <Tabs.Tab value="test">Test</Tabs.Tab>
                    )}
                    {selected.presetCapable && editing ? <Tabs.Tab value="presets">Presets</Tabs.Tab> : null}
                    {!selected.private && editing ? <Tabs.Tab value="triggers">Triggers</Tabs.Tab> : null}
                    {selected.private || editing ? <Tabs.Tab value="settings">Settings</Tabs.Tab> : null}
                  </Tabs.List>
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    size="sm"
                    aria-label={asideOpen ? "Close sidebar" : "Open sidebar"}
                    aria-expanded={asideOpen}
                    onClick={() => setAsideOpen((open) => !open)}
                  >
                    {asideOpen ? <IconChevronRight size={16} stroke={1.5} /> : <IconChevronLeft size={16} stroke={1.5} />}
                  </ActionIcon>
                </div>
                {selected.private || (selected.crafted && !showCodeTools) ? null : (
                <Tabs.Panel value="test" className="intx-interface-tab">
                  {mcpServer ? (
                    <McpToolTest key={mcpReload} toolKey={selected.key} reloadKey={mcpReload} editing={editing} />
                  ) : selected.presetCapable ? (
                    <PresetToolTest
                      key={`${selected.key}:${presetsReload}`}
                      toolKey={selected.key}
                      pluginKey={selected.pluginKey}
                      parameters={selected.parameters}
                    />
                  ) : (
                    <ToolTest
                      key={selected.key}
                      toolKey={selected.key}
                      pluginKey={selected.pluginKey}
                      parameters={selected.parameters}
                    />
                  )}
                </Tabs.Panel>
                )}
                {selected.presetCapable && editing ? (
                  <Tabs.Panel value="presets" className="intx-interface-tab">
                    <ToolPresets
                      key={selected.key}
                      toolKey={selected.key}
                      onSaved={() => setPresetsReload((n) => n + 1)}
                    />
                  </Tabs.Panel>
                ) : null}
                {showBuild ? (
                  <Tabs.Panel value="build" className="intx-interface-tab">
                    <ChatPanel
                      key={selected.key}
                      messages={messagesByKey[selected.key] ?? []}
                      loading={loadingChat}
                      busy={runningByKey[selected.key] === true}
                      onSend={onSend}
                      onEdit={onEdit}
                      onStop={async () => {
                        submitAbort.current?.abort();
                      }}
                      onError={setError}
                      placeholder={
                        selected.crafted
                          ? "Describe the tool, or ask for a change…"
                          : "Describe how to change the response…"
                      }
                      emptyLabel={
                        selected.crafted
                          ? "Describe the tool. Later messages revise it."
                          : "data is the service response. The default returns it unchanged."
                      }
                    />
                  </Tabs.Panel>
                ) : null}
                {!selected.private && editing ? (
                  <Tabs.Panel value="triggers" className="intx-interface-tab">
                    <ToolTriggers key={selected.key} toolKey={selected.key} mcpServer={mcpServer} />
                  </Tabs.Panel>
                ) : null}
                {selected.private || editing ? (
                <Tabs.Panel value="settings" className="intx-interface-tab">
                  {selected.private ? (
                    <PrivateToolSettings name={selected.name} description={selected.description} />
                  ) : selected.instance ? (
                    <InstanceSettings
                      key={selected.key}
                      name={selected.name}
                      description={selected.description}
                      pluginName={selected.pluginName}
                      pluginKey={selected.pluginKey}
                      fields={selected.fields}
                      settings={selected.settings}
                      folder={selected.folder ?? ""}
                      starred={selected.starred === true}
                      folders={sidebarFolderNames(tools)}
                      enabled={selected.enabled}
                      cacheEnabled={selected.cacheEnabled === true}
                      cacheTtlSeconds={selected.cacheTtlSeconds ?? 3600}
                      busy={toolBusy === selected.key}
                      onSave={(settings) => onSaveSettings(selected.key, settings)}
                      onPlacement={(placement) => onPlacement(selected.key, placement)}
                      onToggleEnabled={(enabled) => onToggleTool(selected, enabled)}
                      onDelete={() => onDelete(selected)}
                      toolKey={selected.key}
                    />
                  ) : (
                    <ToolSettings
                      key={selected.key}
                      name={selected.name}
                      description={selected.description}
                      secrets={selected.secrets}
                      folder={selected.folder ?? ""}
                      starred={selected.starred === true}
                      folders={sidebarFolderNames(tools)}
                      enabled={selected.enabled}
                      cacheEnabled={selected.cacheEnabled === true}
                      cacheTtlSeconds={selected.cacheTtlSeconds ?? 3600}
                      busy={toolBusy === selected.key || runningByKey[selected.key] === true}
                      onSave={(settings) => onSaveSettings(selected.key, settings)}
                      onPlacement={(placement) => onPlacement(selected.key, placement)}
                      onToggleEnabled={(enabled) => onToggleTool(selected, enabled)}
                      onDelete={() => onDelete(selected)}
                      toolKey={selected.key}
                    />
                  )}
                </Tabs.Panel>
                ) : null}
              </Tabs>
            }
          >
            <Box className="intx-interface-stage">
              {selected.instance && !selected.pluginName ? (
                <EmptyBody picture="tool" sentence="This plugin is no longer installed." />
              ) : selected.crafted && !showCodeTools ? (
                <EmptyBody
                  picture="tool"
                  sentence="Code tools need a Worker Loader. Add worker_loaders to wrangler.jsonc on Workers Paid."
                />
              ) : selected.crafted && (editing || hasCode) ? (
                <Box className="intx-code-tool">
                  <Stack gap="md" className="intx-code-tool-meta">
                    <Text fw={600}>{selected.name}</Text>
                    {selected.description ? <Text size="sm">{selected.description}</Text> : null}
                    <Stack gap="xs">
                      <Text size="sm" fw={500}>
                        Payload
                      </Text>
                      <ToolPayload parameters={selected.parameters} />
                    </Stack>
                  </Stack>
                  <ToolSource
                    sourceKey={selected.key}
                    code={selected.code}
                    editing={editing}
                    locked={runningByKey[selected.key] === true}
                    onSave={(code) => onSaveCode(selected.key, code)}
                  />
                </Box>
              ) : selected.crafted ? (
                <EmptyBody picture="tool" sentence="The tool appears here after the first reply." />
              ) : (
                <Box className="intx-code-tool">
                  <Box className={mcpServer ? "intx-code-tool-meta intx-code-tool-meta--fill" : "intx-code-tool-meta"}>
                    {mcpServer ? (
                      <McpServerTools
                        key={mcpReload}
                        toolKey={selected.key}
                        name={selected.name}
                        description={selected.description}
                        reloadKey={mcpReload}
                        editing={editing}
                      />
                    ) : (
                      <Stack gap="md">
                        <Text fw={600}>{selected.name}</Text>
                        {selected.description ? <Text size="sm">{selected.description}</Text> : null}
                        {selected.pluginKey === "gmail" ||
                        selected.pluginKey === "drive" ||
                        selected.pluginKey === "sheets" ||
                        selected.pluginKey === "docs" ? (
                          <ConnectionPanel toolKey={selected.key} />
                        ) : null}
                        <Stack gap="xs">
                          <Text size="sm" fw={500}>
                            Payload
                          </Text>
                          <ToolPayload parameters={selected.parameters} />
                        </Stack>
                      </Stack>
                    )}
                  </Box>
                  {selected.private || !showTransform ? null : (
                    <ToolSource
                      sourceKey={selected.key}
                      code={selected.code}
                      editing={editing}
                      locked={runningByKey[selected.key] === true}
                      title="Transform result"
                      note="Test runs the service, then the saved transform."
                      onSave={(code) => onSaveCode(selected.key, code)}
                    />
                  )}
                </Box>
              )}
            </Box>
          </InterfaceWorkspace>
        ) : (
          <EmptyBody
            picture="tool"
            sentence={
              !editing
                ? tools.length === 0
                  ? "No tools yet."
                  : "Select a tool."
                : tools.length === 0
                  ? showCodeTools
                    ? "Create a code tool, an API tool, a PG tool, an MCP tool, a Dropbox tool, or a Trello tool."
                    : "Create an API tool, a PG tool, an MCP tool, a Dropbox tool, or a Trello tool."
                  : "Select a tool to enable it for this deployment."
            }
          />
        )}
      </Box>
    </IntxShell>
    <ImportModal opened={importOpen} onClose={() => setImportOpen(false)} />
    </>
  );
}

function ToolSource({
  sourceKey,
  code,
  editing,
  locked,
  title,
  note,
  onSave,
}: {
  sourceKey: string;
  code: string;
  editing: boolean;
  locked: boolean;
  title?: string;
  note?: string;
  onSave: (code: string) => Promise<void>;
}) {
  return (
    <Suspense
      fallback={
        <Center className="intx-code-editor-frame">
          <Loader size="sm" />
        </Center>
      }
    >
      <CodeToolEditor
        key={sourceKey}
        sourceKey={sourceKey}
        code={code}
        editing={editing}
        locked={locked}
        title={title}
        note={note}
        onSave={onSave}
      />
    </Suspense>
  );
}

function ToolPayload({ parameters }: { parameters: AdminTool["parameters"] }) {
  const names = Object.keys(parameters.properties);
  if (names.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        This tool takes no arguments.
      </Text>
    );
  }
  return (
    <Stack gap="sm">
      {names.map((name) => {
        const property = parameters.properties[name];
        const required = parameters.required.includes(name);
        return (
          <Stack key={name} gap={2}>
            <Text size="sm">
              <Text span ff="monospace" fw={600}>
                {name}
              </Text>
              <Text span c="dimmed">
                {" "}
                {property.type}
                {required ? ", required" : ""}
              </Text>
            </Text>
            {property.description ? (
              <Text size="xs" c="dimmed">
                {property.description}
              </Text>
            ) : null}
            {property.enum && property.enum.length > 0 ? (
              <Text size="xs" c="dimmed">
                {property.enum.join(", ")}
              </Text>
            ) : null}
          </Stack>
        );
      })}
    </Stack>
  );
}
