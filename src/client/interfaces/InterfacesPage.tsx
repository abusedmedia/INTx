import { ActionIcon, Alert, Box, Center, Loader, Tabs, Text } from "@mantine/core";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { api, messageOf } from "../api";
import { readAppLocation, updateAppSearch } from "../extension-context";
import { useExtension } from "../extension";
import { ChatPanel, type ChatMessage } from "../chat/ChatPanel";
import { InterfaceFrame, interfaceFrameDoc } from "./InterfaceFrame";
import { InterfacePickList, type InterfacePick } from "./InterfacePickList";
import { InterfaceSettings } from "./InterfaceSettings";
import { InterfaceVersions, type InterfaceVersionPick } from "./InterfaceVersions";
import { applyPermalink, permalinkId } from "../permalink";
import type { AppSection } from "../sections";
import { EmptyBody } from "../shell/EmptyBody";
import { IntxShell } from "../shell/IntxShell";
import { useAccent } from "../theme/AccentProvider";

type InterfaceSummary = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  kind: "code" | "record";
  role: "owner" | "member";
};

function sortInterfaces(items: InterfaceSummary[]): InterfaceSummary[] {
  return [...items].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "code" ? 1 : -1;
    if (a.kind === "code") return a.name.localeCompare(b.name);
    return a.createdAt.localeCompare(b.createdAt);
  });
}

type InterfaceRecord = InterfaceSummary & {
  prompt: string;
  html: string;
  css: string;
  js: string;
  source: string;
  compiled: string;
  inputSchema: string;
  headVersionId: string | null;
};

type InterfaceTurnBody = {
  interface: InterfaceRecord;
  messages: ChatMessage[];
  versions: InterfaceVersionPick[];
};

type ToolChoice = { key: string; name: string; description: string; selected: boolean };
type AgentChoice = { id: string; name: string; selected: boolean; shared: boolean };

function toolPick(tool: ToolChoice): InterfacePick {
  return { id: tool.key, name: tool.name, description: "", selected: tool.selected };
}

function agentPick(agent: AgentChoice): InterfacePick {
  return {
    id: agent.id,
    name: agent.name,
    description: agent.shared ? "Shared" : "",
    selected: agent.selected,
  };
}

function loadTools(interfaceId: string): Promise<InterfacePick[]> {
  return api<{ tools: ToolChoice[] }>(`/api/interfaces/${interfaceId}/tools`).then((body) => body.tools.map(toolPick));
}

function saveTools(interfaceId: string, ids: string[]): Promise<InterfacePick[]> {
  return api<{ tools: ToolChoice[] }>(`/api/interfaces/${interfaceId}/tools`, {
    method: "PUT",
    body: JSON.stringify({ keys: ids }),
  }).then((body) => body.tools.map(toolPick));
}

function loadAgents(interfaceId: string): Promise<InterfacePick[]> {
  return api<{ agents: AgentChoice[] }>(`/api/interfaces/${interfaceId}/agents`).then((body) =>
    body.agents.map(agentPick),
  );
}

function saveAgents(interfaceId: string, ids: string[]): Promise<InterfacePick[]> {
  return api<{ agents: AgentChoice[] }>(`/api/interfaces/${interfaceId}/agents`, {
    method: "PUT",
    body: JSON.stringify({ ids }),
  }).then((body) => body.agents.map(agentPick));
}

function interfaceIdFromUrl(): string | null {
  return permalinkId(readAppLocation().search, "i");
}

function setInterfaceInUrl(interfaceId: string | null) {
  updateAppSearch("/apps", (url) => applyPermalink(url, "i", interfaceId));
}

export function InterfacesPage({
  user,
  admin,
  sections,
  editing,
  active,
}: {
  user: { email: string; name: string };
  admin: boolean;
  sections: AppSection[];
  editing: boolean;
  active: boolean;
}) {
  const { accent } = useAccent();
  const extension = useExtension();
  const [interfaces, setInterfaces] = useState<InterfaceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(() => interfaceIdFromUrl());
  const [recordsById, setRecordsById] = useState<Record<string, InterfaceRecord>>({});
  const [messagesById, setMessagesById] = useState<Record<string, ChatMessage[]>>({});
  const [versionsById, setVersionsById] = useState<Record<string, InterfaceVersionPick[]>>({});
  const [runningById, setRunningById] = useState<Record<string, boolean>>({});
  const [loadingChat, setLoadingChat] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asideOpen, setAsideOpen] = useState(true);
  const creating = useRef(false);
  const selectedIdRef = useRef(selectedId);
  const runningRef = useRef(runningById);
  const messagesRef = useRef(messagesById);
  const skipLoad = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  messagesRef.current = messagesById;

  function applyTurn(interfaceId: string, body: InterfaceTurnBody) {
    const saved = body.interface;
    setInterfaces((current) => {
      const rest = current.filter((item) => item.id !== saved.id);
      return sortInterfaces([...rest, saved]);
    });
    setRecordsById((current) => ({ ...current, [interfaceId]: saved }));
    setMessagesById((current) => ({ ...current, [interfaceId]: body.messages }));
    setVersionsById((current) => ({ ...current, [interfaceId]: body.versions }));
  }

  useEffect(() => {
    if (!active) return;
    setInterfaceInUrl(selectedId);
  }, [active, selectedId]);

  useEffect(() => {
    api<{ interfaces: InterfaceSummary[] }>("/api/interfaces")
      .then((body) => setInterfaces(sortInterfaces(body.interfaces)))
      .catch((err: unknown) => setError(messageOf(err)))
      .finally(() => setLoading(false));
  }, []);

  function setRunning(interfaceId: string, running: boolean) {
    const next = { ...runningRef.current, [interfaceId]: running };
    runningRef.current = next;
    setRunningById(next);
  }

  useEffect(() => {
    if (!selectedId) {
      setLoadingChat(false);
      return;
    }
    const interfaceId = selectedId;
    if (skipLoad.current === interfaceId) {
      skipLoad.current = null;
      setLoadingChat(false);
      return;
    }
    if (runningRef.current[interfaceId]) {
      setLoadingChat(false);
      return;
    }
    let cancelled = false;
    setLoadingChat(!messagesRef.current[interfaceId]);
    setError(null);
    api<InterfaceTurnBody>(`/api/interfaces/${interfaceId}`)
      .then((body) => {
        if (cancelled || runningRef.current[interfaceId]) return;
        applyTurn(interfaceId, body);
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
  }, [selectedId]);

  function selectInterface(id: string | null) {
    setSelectedId(id);
    setError(null);
  }

  async function onNewInterface() {
    if (creating.current) return;
    creating.current = true;
    setError(null);
    try {
      const body = await api<{ interface: InterfaceRecord }>("/api/interfaces", {
        method: "POST",
        body: JSON.stringify({}),
      });
      const saved = body.interface;
      setInterfaces((current) => sortInterfaces([...current, saved]));
      skipLoad.current = saved.id;
      setRecordsById((current) => ({ ...current, [saved.id]: saved }));
      setMessagesById((current) => ({ ...current, [saved.id]: [] }));
      setVersionsById((current) => ({ ...current, [saved.id]: [] }));
      selectInterface(saved.id);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      creating.current = false;
    }
  }

  async function onRename(id: string, name: string) {
    const body = await api<{ interface: InterfaceRecord }>(`/api/interfaces/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
    const saved = body.interface;
    setInterfaces((current) => current.map((item) => (item.id === id ? { ...item, name: saved.name } : item)));
    setRecordsById((current) => {
      const row = current[id];
      if (!row) return current;
      return { ...current, [id]: { ...row, name: saved.name } };
    });
  }

  async function onDelete(id: string) {
    await api(`/api/interfaces/${id}`, { method: "DELETE" });
    setInterfaces((current) => current.filter((item) => item.id !== id));
    setVersionsById((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    if (selectedIdRef.current === id) selectInterface(null);
  }

  async function onRestoreVersion(versionId: string) {
    const interfaceId = selectedIdRef.current;
    if (!interfaceId || runningRef.current[interfaceId]) return;
    setError(null);
    try {
      const body = await api<InterfaceTurnBody>(
        `/api/interfaces/${interfaceId}/versions/${versionId}/restore`,
        { method: "POST", body: JSON.stringify({}) },
      );
      applyTurn(interfaceId, body);
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function onSend(content: string) {
    const interfaceId = selectedIdRef.current;
    if (!interfaceId || runningRef.current[interfaceId]) return;
    setRunning(interfaceId, true);
    setError(null);
    const optimistic: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: "user",
      content,
      createdAt: new Date().toISOString(),
    };
    setMessagesById((current) => ({
      ...current,
      [interfaceId]: [...(current[interfaceId] ?? []), optimistic],
    }));
    try {
      const body = await api<InterfaceTurnBody>(`/api/interfaces/${interfaceId}/messages`, {
        method: "POST",
        body: JSON.stringify({ content }),
      });
      applyTurn(interfaceId, body);
    } catch (err) {
      setMessagesById((current) => ({
        ...current,
        [interfaceId]: (current[interfaceId] ?? []).filter((message) => message.id !== optimistic.id),
      }));
      if (selectedIdRef.current !== interfaceId) return;
      setError(messageOf(err));
      throw err;
    } finally {
      setRunning(interfaceId, false);
    }
  }

  const record = selectedId ? (recordsById[selectedId] ?? null) : null;
  const summary = selectedId ? interfaces.find((item) => item.id === selectedId) : undefined;
  const kind = record?.kind ?? summary?.kind;
  const role = record?.role ?? summary?.role;
  const configureBuiltIn = admin && kind === "code";
  const showAside = (editing && kind === "record" && role === "owner") || configureBuiltIn;
  const versions = selectedId ? (versionsById[selectedId] ?? []) : [];
  const currentVersion = versions.find((version) => version.current);
  const headIsLatest = !currentVersion || currentVersion.id === versions[versions.length - 1]?.id;
  const frame = record ? interfaceFrameDoc(record, extension.origin ?? window.location.origin, accent) : null;

  return (
    <IntxShell
      section="interfaces"
      user={user}
      admin={admin}
      sections={sections}
      interfaces={interfaces.map((item) => ({ ...item, running: runningById[item.id] === true }))}
      loadingInterfaces={loading}
      selectedInterfaceId={selectedId}
      onSelectInterface={selectInterface}
      onNewInterface={() => void onNewInterface()}
      editing={editing}
    >
      <Box className={`intx-page ${selectedId ? "intx-page--interface" : "intx-page--empty"}`}>
        {error ? (
          <Alert color="red" title="Something went wrong" m="sm">
            {error}
          </Alert>
        ) : null}
        {selectedId ? (
        <Box className="intx-interface-workspace">
          <Box className="intx-interface-stage">
            {frame && record ? (
              <InterfaceFrame
                interfaceId={record.id}
                title={record.name}
                doc={frame.doc}
                className="intx-interface-frame"
                frameKey={record.updatedAt}
                notifyTheme={frame.theme}
              />
            ) : (
              <EmptyBody
                picture="interface"
                sentence={
                  kind === "code"
                    ? "This page ships with the deployment."
                    : "The page appears here after the first reply."
                }
              />
            )}
          </Box>
          {showAside ? (
          <Box className={`intx-interface-aside${asideOpen ? "" : " intx-interface-aside--collapsed"}`}>
            <Tabs
              key={selectedId}
              defaultValue={kind === "code" ? "tools" : "build"}
              keepMounted
              keepMountedMode="display-none"
              className="intx-interface-tabs"
            >
              <div className="intx-interface-aside-bar">
                <Tabs.List>
                  {kind === "code" ? null : <Tabs.Tab value="build">Build</Tabs.Tab>}
                  {kind === "code" ? null : <Tabs.Tab value="history">History</Tabs.Tab>}
                  <Tabs.Tab value="tools">Tools</Tabs.Tab>
                  <Tabs.Tab value="agents">Agents</Tabs.Tab>
                  {kind === "code" ? null : <Tabs.Tab value="settings">Settings</Tabs.Tab>}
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
              {kind === "code" ? null : (
              <Tabs.Panel value="build" className="intx-interface-tab">
                {!headIsLatest ? (
                  <Text size="xs" c="dimmed" px="sm" pt="xs" className="intx-interface-version-warn">
                    A new message removes later versions.
                  </Text>
                ) : null}
                <ChatPanel
                  key={selectedId}
                  messages={messagesById[selectedId] ?? []}
                  loading={loadingChat}
                  busy={runningById[selectedId] === true}
                  onSend={onSend}
                  onError={setError}
                  placeholder="Describe the page, or ask for a change… Type / to use a skill"
                  useSkills
                  emptyLabel="Describe the page. Later messages revise it."
                />
              </Tabs.Panel>
              )}
              {kind === "code" ? null : (
              <Tabs.Panel value="history" className="intx-interface-tab">
                <InterfaceVersions
                  versions={versions}
                  disabled={runningById[selectedId] === true}
                  onSelect={(versionId) => void onRestoreVersion(versionId)}
                />
              </Tabs.Panel>
              )}
              <Tabs.Panel value="tools" className="intx-interface-tab">
                <InterfacePickList
                  load={() => loadTools(selectedId)}
                  save={(ids) => saveTools(selectedId, ids)}
                  hint="Checked tools are named in the prompt and can be called from this page."
                  empty="No tools are enabled."
                  onError={setError}
                />
              </Tabs.Panel>
              <Tabs.Panel value="agents" className="intx-interface-tab">
                <InterfacePickList
                  load={() => loadAgents(selectedId)}
                  save={(ids) => saveAgents(selectedId, ids)}
                  hint="Checked agents are named in the prompt and can be called from this page."
                  empty="No agents are open to you."
                  onError={setError}
                />
              </Tabs.Panel>
              {kind === "code" ? null : (
              <Tabs.Panel value="settings" className="intx-interface-tab">
                <InterfaceSettings
                  key={selectedId}
                  name={record?.name ?? interfaces.find((item) => item.id === selectedId)?.name ?? ""}
                  inputSchema={record?.inputSchema ?? ""}
                  onSave={(name) => onRename(selectedId, name)}
                  onDelete={() => onDelete(selectedId)}
                />
              </Tabs.Panel>
              )}
            </Tabs>
          </Box>
          ) : null}
        </Box>
        ) : loading ? (
          <Center className="intx-empty-body">
            <Loader size="sm" />
          </Center>
        ) : (
          <EmptyBody
            picture="interface"
            sentence={
              !editing
                ? interfaces.length === 0
                  ? "No apps yet."
                  : "Select an app."
                : interfaces.length === 0
                  ? "Create an app, then describe the page."
                  : "Select an app, or create one to start."
            }
          />
        )}
      </Box>
    </IntxShell>
  );
}
