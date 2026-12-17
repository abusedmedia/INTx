import { ActionIcon, Alert, Box, Center, Group, Loader, SegmentedControl, Tabs } from "@mantine/core";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, messageOf, wasAborted } from "../api";
import { readAppLocation, updateAppSearch } from "../extension-context";
import {
  ChatPanel,
  EMPTY_CHAT_ACTIVITY,
  type ChatActivity,
  type ChatDocumentDraft,
  type ChatMessage,
} from "../chat/ChatPanel";
import {
  CHAT_PAGE_SIZE,
  chatTailChanged,
  mergeChatHasMore,
  mergeChatTail,
  olderChatPageSize,
  prependChatPage,
} from "../chat/chat-page";
import { AgentGrantList, type AgentGrant, type AgentGrantSave } from "../apps/AgentGrantList";
import { ToolGrantList, type ToolGrant, type ToolGrantSave } from "../apps/ToolGrantList";
import { AppPickList, type AppPick } from "../apps/AppPickList";
import { applyPermalink, permalinkId } from "../permalink";
import type { AppSection } from "../sections";
import { EmptyBody } from "../shell/EmptyBody";
import { InterfaceWorkspace } from "../shell/InterfaceWorkspace";
import { IntxShell } from "../shell/IntxShell";
import { sidebarFolderNames } from "../shell/sidebar-list";
import type { SidebarPlacementValue } from "../shell/SidebarPlacement";
import { EMPTY_AGENT_TRIGGERS, type AgentTriggerFlags } from "../../agent-triggers";
import { AgentDatabase } from "./AgentDatabase";
import { AgentFiles } from "./AgentFiles";
import { ImportModal } from "../transfer/ImportModal";
import { AgentSettings, AgentTriggers, type AgentSettingsPatch } from "./AgentSettings";
import { AgentInterface, type AgentInterfaceStage, type AgentInterfaceStatus } from "./AgentInterface";
import { NewAgentModal } from "./NewAgentModal";

type User = { email: string; name: string };
type Agent = {
  id: string;
  name: string;
  instructions: string;
  provider: string;
  model: string;
  created_at: string;
  folder?: string;
  starred?: boolean;
  archived?: boolean;
  sharing?: "shared" | "personal";
  role: "owner" | "member";
  triggers?: AgentTriggerFlags;
  interfaceId?: string | null;
};

type AgentTool = {
  key: string;
  name: string;
  description: string;
  selected: boolean;
  full: boolean;
  presets: { name: string; key: string; description: string; selected: boolean }[];
};

function toolGrant(tool: AgentTool): ToolGrant {
  return {
    key: tool.key,
    name: tool.name,
    description: tool.description,
    full: tool.full,
    presets: tool.presets ?? [],
  };
}

function loadAgentTools(agentId: string): Promise<ToolGrant[]> {
  return api<{ tools: AgentTool[] }>(`/api/agents/${agentId}/tools`).then((body) => body.tools.map(toolGrant));
}

function saveAgentTools(agentId: string, tools: ToolGrantSave[]): Promise<ToolGrant[]> {
  return api<{ tools: AgentTool[] }>(`/api/agents/${agentId}/tools`, {
    method: "PUT",
    body: JSON.stringify({ tools }),
  }).then((body) => body.tools.map(toolGrant));
}

function workflowPick(workflow: { id: string; name: string; description: string; selected: boolean }): AppPick {
  return { id: workflow.id, name: workflow.name, description: workflow.description, selected: workflow.selected };
}

function loadAgentWorkflows(agentId: string): Promise<AppPick[]> {
  return api<{ workflows: { id: string; name: string; description: string; selected: boolean }[] }>(
    `/api/agents/${agentId}/workflows`,
  ).then((body) => body.workflows.map(workflowPick));
}

function saveAgentWorkflows(agentId: string, ids: string[]): Promise<AppPick[]> {
  return api<{ workflows: { id: string; name: string; description: string; selected: boolean }[] }>(
    `/api/agents/${agentId}/workflows`,
    { method: "PUT", body: JSON.stringify({ ids }) },
  ).then((body) => body.workflows.map(workflowPick));
}

function loadAgentAgents(agentId: string): Promise<AgentGrant[]> {
  return api<{
    agents: {
      id: string;
      name: string;
      plainLanguage: boolean;
      shared: boolean;
      calls: { name: string; selected: boolean }[];
      fileCalls?: { name: string; selected: boolean }[];
    }[];
  }>(`/api/agents/${agentId}/agents`).then((body) =>
    body.agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      description: agent.shared ? "Shared with you" : "",
      plainLanguage: agent.plainLanguage,
      calls: agent.calls ?? [],
      fileCalls: agent.fileCalls ?? [],
    })),
  );
}

function saveAgentAgents(agentId: string, agents: AgentGrantSave[]): Promise<AgentGrant[]> {
  return api<{
    agents: {
      id: string;
      name: string;
      plainLanguage: boolean;
      shared: boolean;
      calls: { name: string; selected: boolean }[];
      fileCalls?: { name: string; selected: boolean }[];
    }[];
  }>(`/api/agents/${agentId}/agents`, {
    method: "PUT",
    body: JSON.stringify({ agents }),
  }).then((body) =>
    body.agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      description: agent.shared ? "Shared with you" : "",
      plainLanguage: agent.plainLanguage,
      calls: agent.calls ?? [],
      fileCalls: agent.fileCalls ?? [],
    })),
  );
}

function agentIdFromUrl(): string | null {
  return permalinkId(readAppLocation().search, "a");
}

function setAgentInUrl(agentId: string | null) {
  updateAppSearch("/agents", (url) => applyPermalink(url, "a", agentId));
}

function activityForTurn(body: {
  running?: boolean;
  queued?: boolean;
  queuePosition?: number | null;
  activity?: ChatActivity | null;
}): ChatActivity | null {
  if (body.running !== true) return null;
  if (body.queued === true) {
    const position = body.queuePosition;
    const place = typeof position === "number" && position > 0 ? ` (${position})` : "";
    return { thought: "", steps: [], status: `Waiting for a run slot…${place}` };
  }
  return activityOf(body.activity) ?? EMPTY_CHAT_ACTIVITY;
}

function activityOf(value: ChatActivity | null | undefined): ChatActivity | null {
  if (!value || typeof value !== "object") return null;
  return {
    thought: typeof value.thought === "string" ? value.thought : "",
    status: typeof value.status === "string" && value.status.trim() ? value.status : EMPTY_CHAT_ACTIVITY.status,
    steps: Array.isArray(value.steps) ? value.steps : [],
  };
}

function sameActivity(left: ChatActivity | null, right: ChatActivity | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.thought === right.thought &&
    left.status === right.status &&
    JSON.stringify(left.steps) === JSON.stringify(right.steps)
  );
}

function useAgents() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loadingAgents, setLoadingAgents] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadAgents() {
    const body = await api<{ agents: Agent[] }>("/api/agents");
    setAgents(body.agents);
    return body.agents;
  }

  useEffect(() => {
    loadAgents()
      .catch((err: unknown) => setError(messageOf(err)))
      .finally(() => setLoadingAgents(false));
  }, []);

  async function onNewAgent(input: { name?: string; instructions?: string }, onCreated?: (agent: Agent) => void) {
    setError(null);
    const body = await api<{ agent: Agent }>("/api/agents", {
      method: "POST",
      body: JSON.stringify(input),
    });
    setAgents((prev) => [...prev, body.agent]);
    onCreated?.(body.agent);
  }

  async function onDeleteAgent(agentId: string) {
    setError(null);
    await api(`/api/agents/${agentId}`, { method: "DELETE" });
    setAgents((prev) => prev.filter((agent) => agent.id !== agentId));
    return agentId;
  }

  async function onUpdateAgent(agentId: string, patch: AgentSettingsPatch | SidebarPlacementValue) {
    setError(null);
    const body = await api<{ agent: Agent }>(`/api/agents/${agentId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    mergeAgent(body.agent);
    return body.agent;
  }

  const mergeAgent = useCallback((agent: Agent) => {
    setAgents((prev) =>
      prev.map((row) => (row.id === agent.id ? { ...row, ...agent, triggers: agent.triggers ?? row.triggers } : row)),
    );
  }, []);

  const setAgentTriggers = useCallback((agentId: string, triggers: AgentTriggerFlags) => {
    setAgents((prev) => prev.map((row) => (row.id === agentId ? { ...row, triggers } : row)));
  }, []);

  const addAgent = useCallback((agent: Agent) => {
    setAgents((prev) => (prev.some((row) => row.id === agent.id) ? prev : [...prev, agent]));
  }, []);

  return {
    agents,
    loadingAgents,
    error,
    setError,
    loadAgents,
    mergeAgent,
    addAgent,
    setAgentTriggers,
    onNewAgent,
    onDeleteAgent,
    onUpdateAgent,
  };
}

function AgentSurface({
  agent,
  chat,
  onError,
  view: viewProp,
  onViewChange,
  interfaceStage = "preview",
  onInterfaceStage,
  onInterfaceStatus,
}: {
  agent: Agent;
  chat: ReactNode;
  onError: (message: string) => void;
  view?: "interface" | "chat";
  onViewChange?: (view: "interface" | "chat") => void;
  interfaceStage?: AgentInterfaceStage;
  onInterfaceStage?: (stage: AgentInterfaceStage) => void;
  onInterfaceStatus?: (status: AgentInterfaceStatus) => void;
}) {
  const [internalView, setInternalView] = useState<"interface" | "chat">(agent.interfaceId ? "interface" : "chat");
  const [localStage, setLocalStage] = useState<AgentInterfaceStage>("preview");
  const controlled = viewProp !== undefined && onViewChange !== undefined;
  const view = controlled ? viewProp : internalView;
  const stageControlled = onInterfaceStage !== undefined;
  const stage = stageControlled ? interfaceStage : localStage;
  function setView(next: "interface" | "chat") {
    if (controlled) onViewChange(next);
    else setInternalView(next);
  }
  function changeStage(next: AgentInterfaceStage) {
    if (onInterfaceStage) onInterfaceStage(next);
    else setLocalStage(next);
  }
  useEffect(() => {
    if (!controlled) setInternalView(agent.interfaceId ? "interface" : "chat");
    if (!stageControlled) setLocalStage("preview");
  }, [agent.id, agent.interfaceId, controlled, stageControlled]);
  if (!agent.interfaceId) return chat;
  return (
    <div className="intx-agent-surface">
      <Group gap="sm" px="sm" py={6}>
        <SegmentedControl
          size="xs"
          value={view}
          onChange={(value) => setView(value === "chat" ? "chat" : "interface")}
          data={[
            { value: "interface", label: "Interface" },
            { value: "chat", label: "Chat" },
          ]}
          aria-label="Agent view"
        />
      </Group>
      <div className="intx-agent-surface-body">
        {view === "chat" ? (
          chat
        ) : (
          <AgentInterface
            agentId={agent.id}
            title={agent.name}
            owner={agent.role === "owner"}
            stage={stage}
            onStage={changeStage}
            showToggle={agent.role === "owner" && !stageControlled}
            onStatus={onInterfaceStatus}
            onError={onError}
          />
        )}
      </div>
    </div>
  );
}

function AsideSubTabs({
  value,
  onChange,
  tabs,
  children,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  tabs: readonly { value: string; label: string }[];
  children: ReactNode;
}) {
  return (
    <Tabs value={value} onChange={onChange} keepMounted keepMountedMode="display-none" className="intx-interface-subtabs">
      <Tabs.List>
        {tabs.map((tab) => (
          <Tabs.Tab key={tab.value} value={tab.value}>
            {tab.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {children}
    </Tabs>
  );
}

function AgentWorkspace({
  agent,
  asideOpen,
  onToggleAside,
  messages,
  loading,
  busy,
  activity,
  hasMore,
  loadingOlder,
  onLoadOlder,
  onSend,
  onConfirmDatabase,
  onEdit,
  onStop,
  onFork,
  onClear,
  onError,
  onLoadDocument,
  onSave,
  onPlacement,
  onArchived,
  folders,
  onDelete,
  onTriggers,
  editing,
  artifactsEnabled,
}: {
  agent: Agent;
  asideOpen: boolean;
  onToggleAside: () => void;
  messages: ChatMessage[];
  loading: boolean;
  busy: boolean;
  activity: ChatActivity | null;
  hasMore: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => Promise<void>;
  onSend: (content: string, documents?: ChatDocumentDraft[]) => Promise<void>;
  onConfirmDatabase?: (messageId: string) => Promise<void>;
  onEdit: (messageId: string, content: string) => Promise<void>;
  onStop: () => Promise<void>;
  onFork: (messageId: string) => Promise<void>;
  onClear?: () => Promise<void>;
  onError: (message: string | null) => void;
  onLoadDocument: (documentId: string) => Promise<{
    id: string;
    title: string;
    body: string;
    characters: number;
  }>;
  onSave: (patch: AgentSettingsPatch) => Promise<void>;
  onPlacement: (placement: SidebarPlacementValue) => Promise<void>;
  onArchived: (archived: boolean) => Promise<void>;
  folders: readonly string[];
  onDelete: () => Promise<void>;
  onTriggers: (triggers: AgentTriggerFlags) => void;
  editing: boolean;
  artifactsEnabled: boolean;
}) {
  const [asideTab, setAsideTab] = useState<string | null>("settings");
  const [connectionsTab, setConnectionsTab] = useState<string | null>("tools");
  const [storageTab, setStorageTab] = useState<string | null>("database");
  const [view, setView] = useState<"interface" | "chat">(agent.interfaceId ? "interface" : "chat");
  const [interfaceStage, setInterfaceStage] = useState<AgentInterfaceStage>("preview");
  const [interfaceStatus, setInterfaceStatus] = useState<AgentInterfaceStatus | null>(null);
  const [trackedId, setTrackedId] = useState(agent.id);
  const [trackedInterfaceId, setTrackedInterfaceId] = useState(agent.interfaceId ?? null);
  if (trackedId !== agent.id) {
    setTrackedId(agent.id);
    setTrackedInterfaceId(agent.interfaceId ?? null);
    setAsideTab("settings");
    setConnectionsTab("tools");
    setStorageTab("database");
    setView(agent.interfaceId ? "interface" : "chat");
    setInterfaceStage("preview");
    setInterfaceStatus(null);
  } else if ((agent.interfaceId ?? null) !== trackedInterfaceId) {
    setTrackedInterfaceId(agent.interfaceId ?? null);
    setView(agent.interfaceId ? "interface" : "chat");
    setInterfaceStatus(null);
  }
  const ownerAside = editing && agent.role === "owner";
  function openInterfaceStage(next: AgentInterfaceStage) {
    setInterfaceStage(next);
    setView("interface");
  }
  const storageValue = storageTab === "files" && !artifactsEnabled ? "database" : storageTab;
  useEffect(() => {
    if (!ownerAside || !agent.interfaceId) return;
    let cancelled = false;
    void api<{ interface: { app: { editingLocked: boolean } } | null }>(`/api/agents/${agent.id}/interface`)
      .then((result) => {
        if (cancelled) return;
        setInterfaceStatus({
          present: result.interface != null,
          locked: result.interface?.app.editingLocked === true,
          failed: false,
        });
      })
      .catch(() => {
        if (!cancelled) setInterfaceStatus({ present: false, locked: true, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [ownerAside, agent.id, agent.interfaceId]);
  const chat = (
    <ChatPanel
      key={agent.id}
      messages={messages}
      loading={loading}
      busy={busy}
      activity={activity}
      hasMore={hasMore}
      loadingOlder={loadingOlder}
      onLoadOlder={onLoadOlder}
      onSend={onSend}
      onConfirmDatabase={onConfirmDatabase}
      databaseProposalMode="configure"
      onEdit={onEdit}
      onStop={onStop}
      onFork={onFork}
      onClear={onClear}
      onError={onError}
      onLoadDocument={onLoadDocument}
      documentsEnabled
      emptyPicture="agent"
      useApps
    />
  );
  const surface = (
    <AgentSurface
      agent={agent}
      chat={chat}
      onError={onError}
      view={ownerAside ? view : undefined}
      onViewChange={ownerAside ? setView : undefined}
      interfaceStage={interfaceStage}
      onInterfaceStage={ownerAside ? openInterfaceStage : undefined}
      onInterfaceStatus={ownerAside ? setInterfaceStatus : undefined}
    />
  );
  if (agent.role === "member" || !editing) return surface;
  return (
    <InterfaceWorkspace
      asideOpen={asideOpen}
      onToggleAside={onToggleAside}
      aside={
        <Tabs
          key={agent.id}
          value={asideTab}
          onChange={setAsideTab}
          keepMounted
          keepMountedMode="display-none"
          className="intx-interface-tabs"
        >
          <div className="intx-interface-aside-bar">
            <Tabs.List>
              <Tabs.Tab value="settings">Settings</Tabs.Tab>
              <Tabs.Tab value="connections">Connections</Tabs.Tab>
              <Tabs.Tab value="triggers">Triggers</Tabs.Tab>
              <Tabs.Tab value="storage">Storage</Tabs.Tab>
            </Tabs.List>
            <ActionIcon
              variant="subtle"
              color="gray"
              size="sm"
              aria-label={asideOpen ? "Close sidebar" : "Open sidebar"}
              aria-expanded={asideOpen}
              onClick={onToggleAside}
            >
              {asideOpen ? <IconChevronRight size={16} stroke={1.5} /> : <IconChevronLeft size={16} stroke={1.5} />}
            </ActionIcon>
          </div>
          <Tabs.Panel value="settings" className="intx-interface-tab">
            <AgentSettings
              agent={{ ...agent, triggers: agent.triggers }}
              folders={folders}
              onSave={onSave}
              onPlacement={onPlacement}
              onArchived={onArchived}
              onDelete={onDelete}
              hasInterface={Boolean(agent.interfaceId)}
              interfaceStage={interfaceStage}
              interfaceReady={interfaceStatus != null && !interfaceStatus.failed}
              interfaceLocked={interfaceStatus?.locked === true}
              interfaceFailed={interfaceStatus?.failed === true}
              onInterfaceStage={openInterfaceStage}
            />
          </Tabs.Panel>
          <Tabs.Panel value="connections" className="intx-interface-tab">
            <AsideSubTabs
              value={connectionsTab}
              onChange={setConnectionsTab}
              tabs={[
                { value: "tools", label: "Tools" },
                { value: "workflows", label: "Workflows" },
                { value: "agents", label: "Agents" },
              ]}
            >
              <Tabs.Panel value="tools" className="intx-interface-tab">
                <ToolGrantList
                  load={() => loadAgentTools(agent.id)}
                  save={(tools) => saveAgentTools(agent.id, tools)}
                  hint="Enable tools or presets that can be executed from the current agent."
                  empty="No tools are enabled."
                  onError={onError}
                />
              </Tabs.Panel>
              <Tabs.Panel value="workflows" className="intx-interface-tab">
                <AppPickList
                  load={() => loadAgentWorkflows(agent.id)}
                  save={(ids) => saveAgentWorkflows(agent.id, ids)}
                  hint="Enable workflows that can be executed from the current agent."
                  empty="No workflows are enabled."
                  onError={onError}
                />
              </Tabs.Panel>
              <Tabs.Panel value="agents" className="intx-interface-tab">
                <AgentGrantList
                  load={() => loadAgentAgents(agent.id)}
                  save={(agents) => saveAgentAgents(agent.id, agents)}
                  hint="Enable agents that can be executed from the current agent."
                  empty="No other agents are open to you."
                  onError={onError}
                />
              </Tabs.Panel>
            </AsideSubTabs>
          </Tabs.Panel>
          <Tabs.Panel value="triggers" className="intx-interface-tab">
            <AgentTriggers agentId={agent.id} onSaved={onTriggers} />
          </Tabs.Panel>
          <Tabs.Panel value="storage" className="intx-interface-tab">
            <AsideSubTabs
              value={storageValue}
              onChange={setStorageTab}
              tabs={[
                { value: "database", label: "Database" },
                ...(artifactsEnabled ? [{ value: "files", label: "Files" }] : []),
              ]}
            >
              <Tabs.Panel value="database" className="intx-interface-tab">
                {asideTab === "storage" && storageValue === "database" ? (
                  <AgentDatabase agentId={agent.id} personal={agent.sharing === "personal"} />
                ) : null}
              </Tabs.Panel>
              {artifactsEnabled ? (
                <Tabs.Panel value="files" className="intx-interface-tab">
                  {asideTab === "storage" && storageValue === "files" ? (
                    <AgentFiles agentId={agent.id} personal={agent.sharing === "personal"} />
                  ) : null}
                </Tabs.Panel>
              ) : null}
            </AsideSubTabs>
          </Tabs.Panel>
        </Tabs>
      }
    >
      <Box className="intx-interface-stage intx-interface-stage--chat">{surface}</Box>
    </InterfaceWorkspace>
  );
}

export function AgentsPage({
  user,
  admin,
  sections,
  editing,
  active,
  artifactsEnabled,
}: {
  user: User;
  admin: boolean;
  sections: AppSection[];
  editing: boolean;
  active: boolean;
  artifactsEnabled: boolean;
}) {
  const {
    agents,
    loadingAgents,
    error,
    setError,
    onNewAgent,
    onDeleteAgent,
    onUpdateAgent,
    mergeAgent,
    addAgent,
    setAgentTriggers,
  } = useAgents();
  const [selectedId, setSelectedId] = useState<string | null>(() => agentIdFromUrl());
  const [messagesByAgent, setMessagesByAgent] = useState<Record<string, ChatMessage[]>>({});
  const [hasMoreByAgent, setHasMoreByAgent] = useState<Record<string, boolean>>({});
  const [runningByAgent, setRunningByAgent] = useState<Record<string, boolean>>({});
  const [activityByAgent, setActivityByAgent] = useState<Record<string, ChatActivity | null>>({});
  const [pendingByAgent, setPendingByAgent] = useState<Record<string, boolean>>({});
  const [loadingChat, setLoadingChat] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [asideOpen, setAsideOpen] = useState(true);
  const [newAgentOpen, setNewAgentOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const selectedIdRef = useRef(selectedId);
  const resumeOnOpen = useRef(true);
  const runningRef = useRef(runningByAgent);
  const pendingRef = useRef(pendingByAgent);
  const stoppingRef = useRef(false);
  const submitAbort = useRef<AbortController | null>(null);
  const submitRequest = useRef<Promise<unknown> | null>(null);
  const messagesRef = useRef(messagesByAgent);
  const hasMoreRef = useRef(hasMoreByAgent);
  const olderLoadsRef = useRef<Record<string, number>>({});
  selectedIdRef.current = selectedId;
  messagesRef.current = messagesByAgent;
  hasMoreRef.current = hasMoreByAgent;

  type MessagePage = { messages: ChatMessage[]; hasMore?: boolean };

  function applyMessagePage(agentId: string, page: MessagePage, mode: "replace" | "merge" | "prepend") {
    const previous = messagesRef.current[agentId] ?? [];
    const previousHasMore = hasMoreRef.current[agentId] === true;
    const pageHasMore = page.hasMore === true;
    const next =
      mode === "prepend"
        ? prependChatPage(previous, page.messages)
        : mode === "merge"
          ? mergeChatTail(previous, page.messages)
          : page.messages;
    const nextHasMore =
      mode === "prepend"
        ? pageHasMore
        : mode === "merge"
          ? mergeChatHasMore(previous, page.messages, pageHasMore, previousHasMore)
          : pageHasMore;
    if (mode === "replace") olderLoadsRef.current = { ...olderLoadsRef.current, [agentId]: 0 };
    if (mode === "prepend") {
      olderLoadsRef.current = {
        ...olderLoadsRef.current,
        [agentId]: (olderLoadsRef.current[agentId] ?? 0) + 1,
      };
    }
    messagesRef.current = { ...messagesRef.current, [agentId]: next };
    hasMoreRef.current = { ...hasMoreRef.current, [agentId]: nextHasMore };
    setMessagesByAgent((current) => ({ ...current, [agentId]: next }));
    setHasMoreByAgent((current) => ({ ...current, [agentId]: nextHasMore }));
  }

  const selected = agents.find((agent) => agent.id === selectedId) ?? null;

  useEffect(() => {
    if (!active) {
      resumeOnOpen.current = true;
      return;
    }
    if (resumeOnOpen.current) {
      resumeOnOpen.current = false;
      const fromUrl = agentIdFromUrl();
      if (fromUrl && fromUrl !== selectedId) return;
    }
    setAgentInUrl(selectedId);
  }, [active, selectedId]);

  useEffect(() => {
    if (loadingAgents || agents.length === 0) return;
    if (active) {
      const fromUrl = agentIdFromUrl();
      if (fromUrl && agents.some((agent) => agent.id === fromUrl)) {
        if (fromUrl !== selectedId) setSelectedId(fromUrl);
        return;
      }
      if (fromUrl && fromUrl !== selectedId) setAgentInUrl(selectedId);
    }
    if (selectedId && agents.some((agent) => agent.id === selectedId)) return;
    const visible = agents.filter((agent) => agent.archived !== true);
    if (visible.length === 1) selectAgent(visible[0]!.id);
  }, [active, loadingAgents, agents, selectedId]);

  function selectAgent(id: string | null) {
    setSelectedId(id);
  }

  function setRunning(agentId: string, running: boolean) {
    const next = { ...runningRef.current, [agentId]: running };
    runningRef.current = next;
    setRunningByAgent(next);
  }

  function setActivity(agentId: string, activity: ChatActivity | null) {
    setActivityByAgent((current) => {
      if (sameActivity(current[agentId] ?? null, activity)) return current;
      return { ...current, [agentId]: activity };
    });
  }

  function setPending(agentId: string, pending: boolean) {
    const next = { ...pendingRef.current, [agentId]: pending };
    pendingRef.current = next;
    setPendingByAgent(next);
  }

  useEffect(() => {
    if (!selectedId) {
      setLoadingChat(false);
      return;
    }
    const agentId = selectedId;
    if (pendingRef.current[agentId] || stoppingRef.current) {
      setLoadingChat(false);
      return;
    }
    let cancelled = false;
    setLoadingChat(!messagesRef.current[agentId]);
    setError(null);
    api<{
      agent: Agent;
      messages: ChatMessage[];
      hasMore?: boolean;
      running: boolean;
      queued?: boolean;
      queuePosition?: number | null;
      activity?: ChatActivity | null;
    }>(`/api/agents/${agentId}/messages?limit=${CHAT_PAGE_SIZE}`)
      .then((body) => {
        if (cancelled || pendingRef.current[agentId] || stoppingRef.current) return;
        applyMessagePage(agentId, body, "replace");
        setRunning(agentId, body.running === true);
        setActivity(agentId, activityForTurn(body));
        mergeAgent(body.agent);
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
  }, [selectedId, setError, mergeAgent]);

  useEffect(() => {
    if (!active || !selectedId) return;
    const agentId = selectedId;
    let cancelled = false;

    async function pull() {
      if (pendingRef.current[agentId] || stoppingRef.current) return;
      const body = await api<{
        messages: ChatMessage[];
        hasMore?: boolean;
        running: boolean;
        queued?: boolean;
        queuePosition?: number | null;
        activity?: ChatActivity | null;
      }>(`/api/agents/${agentId}/messages?limit=${CHAT_PAGE_SIZE}`);
      if (cancelled || pendingRef.current[agentId] || stoppingRef.current) return;
      const previous = messagesRef.current[agentId] ?? [];
      if (chatTailChanged(previous, body.messages)) applyMessagePage(agentId, body, "merge");
      if ((runningRef.current[agentId] === true) !== (body.running === true)) {
        setRunning(agentId, body.running === true);
      }
      setActivity(agentId, activityForTurn(body));
    }

    void pull().catch(() => undefined);
    const timer = window.setInterval(() => {
      void pull().catch(() => undefined);
    }, runningRef.current[agentId] ? 400 : 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [active, selectedId, runningByAgent[selectedId ?? ""] === true]);

  function handleNewAgent() {
    setNewAgentOpen(true);
  }

  async function createAgentFromModal(input: { name: string; instructions: string }) {
    await onNewAgent(
      { name: input.name || undefined, instructions: input.instructions },
      (agent) => selectAgent(agent.id),
    );
  }

  async function handleDeleteAgent(agentId: string) {
    await onDeleteAgent(agentId);
    if (selectedIdRef.current === agentId) selectAgent(null);
  }

  async function forkAt(messageId: string) {
    const agentId = selectedIdRef.current;
    if (!agentId) return;
    const body = await api<{ agent: Agent; messages: ChatMessage[]; hasMore?: boolean }>(
      `/api/agents/${agentId}/fork`,
      {
        method: "POST",
        body: JSON.stringify({ messageId }),
      },
    );
    addAgent(body.agent);
    applyMessagePage(body.agent.id, body, "replace");
    selectAgent(body.agent.id);
  }

  async function clearMessages() {
    const agentId = selectedIdRef.current;
    if (!agentId) throw new Error("The messages could not be cleared.");
    if (pendingRef.current[agentId] || runningRef.current[agentId]) {
      throw new Error("This agent is already running.");
    }
    setPending(agentId, true);
    try {
      const body = await api<{ messages: ChatMessage[]; hasMore?: boolean }>(
        `/api/agents/${agentId}/messages`,
        {
          method: "DELETE",
        },
      );
      applyMessagePage(agentId, body, "replace");
    } finally {
      setPending(agentId, false);
    }
  }

  async function loadOlderMessages() {
    const agentId = selectedIdRef.current;
    if (!agentId) return;
    const existing = messagesRef.current[agentId] ?? [];
    const oldest = existing[0];
    if (!oldest || hasMoreRef.current[agentId] !== true) return;
    const limit = olderChatPageSize(olderLoadsRef.current[agentId] ?? 0);
    setLoadingOlder(true);
    try {
      const body = await api<{ messages: ChatMessage[]; hasMore?: boolean }>(
        `/api/agents/${agentId}/messages?limit=${limit}&before=${encodeURIComponent(oldest.id)}`,
      );
      applyMessagePage(agentId, body, "prepend");
    } finally {
      setLoadingOlder(false);
    }
  }

  async function editMessage(messageId: string, content: string) {
    const agentId = selectedIdRef.current;
    const trimmed = content.trim();
    if (!agentId || !trimmed) {
      const message = "The message could not be sent.";
      setError(message);
      throw new Error(message);
    }
    if (pendingRef.current[agentId] || runningRef.current[agentId]) {
      const message = "This agent is already running.";
      setError(message);
      throw new Error(message);
    }
    setPending(agentId, true);
    setActivity(agentId, null);
    setError(null);
    const previous = messagesRef.current[agentId] ?? [];
    const index = previous.findIndex((message) => message.id === messageId);
    const optimistic: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: "user",
      content: trimmed,
      createdAt: new Date().toISOString(),
      steps: [],
      thought: "",
    };
    setMessagesByAgent((current) => ({
      ...current,
      [agentId]: [...(index < 0 ? previous : previous.slice(0, index)), optimistic],
    }));
    const controller = new AbortController();
    submitAbort.current = controller;
    const request = api<{
      messages: ChatMessage[];
      hasMore?: boolean;
      running: boolean;
      queued?: boolean;
      queuePosition?: number | null;
    }>(
      `/api/agents/${agentId}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ content: trimmed, messageId }),
        signal: controller.signal,
      },
    );
    submitRequest.current = request;
    try {
      const body = await request;
      applyMessagePage(agentId, body, "merge");
      setRunning(agentId, body.running === true);
      setActivity(agentId, activityForTurn(body));
    } catch (err) {
      if (wasAborted(err) || stoppingRef.current) return;
      try {
        const body = await api<{
          messages: ChatMessage[];
          hasMore?: boolean;
          running: boolean;
          queued?: boolean;
          queuePosition?: number | null;
          activity?: ChatActivity | null;
        }>(`/api/agents/${agentId}/messages?limit=${CHAT_PAGE_SIZE}`);
        applyMessagePage(agentId, body, "merge");
        setRunning(agentId, body.running === true);
        setActivity(agentId, activityForTurn(body));
      } catch {
        applyMessagePage(agentId, { messages: previous, hasMore: hasMoreRef.current[agentId] }, "replace");
      }
      if (selectedIdRef.current === agentId) setError(messageOf(err));
      throw err;
    } finally {
      if (submitRequest.current === request) submitRequest.current = null;
      setPending(agentId, false);
    }
  }

  async function stopSubmit() {
    const agentId = selectedIdRef.current;
    if (!agentId) return;
    const pending = submitRequest.current;
    stoppingRef.current = true;
    submitAbort.current?.abort();
    setError(null);
    try {
      await applyStop(agentId);
      if (pending) {
        await pending.catch(() => undefined);
        if (selectedIdRef.current === agentId) await applyStop(agentId);
      }
    } finally {
      stoppingRef.current = false;
    }
  }

  async function applyStop(agentId: string) {
    const body = await api<{ messages: ChatMessage[]; hasMore?: boolean }>(
      `/api/agents/${agentId}/stop`,
      { method: "POST" },
    );
    applyMessagePage(agentId, body, "merge");
    setRunning(agentId, false);
    setActivity(agentId, null);
  }

  async function loadDocument(documentId: string) {
    const agentId = selectedIdRef.current;
    if (!agentId) throw new Error("Choose an agent.");
    const body = await api<{
      document: { id: string; title: string; body: string; characters: number };
    }>(`/api/agents/${agentId}/documents/${encodeURIComponent(documentId)}`);
    return body.document;
  }

  async function confirmDatabase(messageId: string) {
    const agentId = selectedIdRef.current;
    if (!agentId) return;
    const saved = await api<{ calls: { name: string }[] }>(`/api/agents/${agentId}/database-proposal`, {
      method: "POST",
      body: JSON.stringify({ messageId }),
    });
    const names = saved.calls.map((call) => call.name).filter(Boolean).join(", ");
    await sendContent(`Saved the database calls${names ? `: ${names}` : ""}.`);
  }

  async function sendContent(content: string, documents?: ChatDocumentDraft[]) {
    const agentId = selectedIdRef.current;
    const trimmed = content.trim();
    const attached = documents ?? [];
    if (
      !agentId ||
      (!trimmed && attached.length < 1) ||
      pendingRef.current[agentId] ||
      runningRef.current[agentId]
    ) {
      return;
    }
    setPending(agentId, true);
    setActivity(agentId, null);
    setError(null);
    const optimistic: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: "user",
      content: trimmed,
      createdAt: new Date().toISOString(),
      steps: [],
      thought: "",
      ...(attached.length > 0
        ? {
            documents: attached.map((document, index) => ({
              id: `pending-doc-${index}`,
              title: document.title,
              characters: document.body.length,
            })),
          }
        : {}),
    };
    setMessagesByAgent((current) => ({
      ...current,
      [agentId]: [...(current[agentId] ?? []), optimistic],
    }));
    const controller = new AbortController();
    submitAbort.current = controller;
    const request = api<{
      messages: ChatMessage[];
      hasMore?: boolean;
      running: boolean;
      queued?: boolean;
      queuePosition?: number | null;
    }>(
      `/api/agents/${agentId}/messages`,
      {
        method: "POST",
        body: JSON.stringify({
          content: trimmed,
          ...(attached.length > 0 ? { documents: attached } : {}),
        }),
        signal: controller.signal,
      },
    );
    submitRequest.current = request;
    try {
      const body = await request;
      applyMessagePage(agentId, body, "merge");
      setRunning(agentId, body.running === true);
      setActivity(agentId, activityForTurn(body));
    } catch (err) {
      if (wasAborted(err) || stoppingRef.current) return;
      try {
        const body = await api<{
          messages: ChatMessage[];
          hasMore?: boolean;
          running: boolean;
          queued?: boolean;
          queuePosition?: number | null;
          activity?: ChatActivity | null;
        }>(`/api/agents/${agentId}/messages?limit=${CHAT_PAGE_SIZE}`);
        applyMessagePage(agentId, body, "merge");
        setRunning(agentId, body.running === true);
        setActivity(agentId, activityForTurn(body));
      } catch {
        setMessagesByAgent((current) => ({
          ...current,
          [agentId]: (current[agentId] ?? []).filter((message) => message.id !== optimistic.id),
        }));
      }
      if (selectedIdRef.current === agentId) setError(messageOf(err));
      throw err;
    } finally {
      if (submitRequest.current === request) submitRequest.current = null;
      setPending(agentId, false);
    }
  }

  return (
    <>
    <NewAgentModal opened={newAgentOpen} onClose={() => setNewAgentOpen(false)} onCreate={createAgentFromModal} />
    <ImportModal opened={importOpen} onClose={() => setImportOpen(false)} />
    <IntxShell
      section="agents"
      user={user}
      admin={admin}
      sections={sections}
      agents={agents.map((agent) => ({
        ...agent,
        createdAt: agent.created_at,
        running: runningByAgent[agent.id] === true || pendingByAgent[agent.id] === true,
        triggers: agent.triggers ?? EMPTY_AGENT_TRIGGERS,
      }))}
      loadingAgents={loadingAgents}
      selectedAgentId={selectedId}
      onSelectAgent={selectAgent}
      onNewAgent={handleNewAgent}
      onImport={() => setImportOpen(true)}
      editing={editing}
    >
      <Box
        className={`intx-page ${
          !selected
            ? "intx-page--empty"
            : selected.role === "member" || !editing
              ? "intx-page--chat"
              : "intx-page--interface"
        }`}
      >
        {error ? (
          <Alert color="red" title="Something went wrong" m="sm">
            {error}
          </Alert>
        ) : null}
        {!selected ? (
          loadingAgents ? (
            <Center className="intx-empty-body">
              <Loader size="sm" />
            </Center>
          ) : (
            <EmptyBody
              picture="agent"
              sentence={
                !editing
                  ? agents.length === 0
                    ? "No agents yet."
                    : "Select an agent."
                  : agents.length === 0
                    ? "Create an agent to start a conversation."
                    : "Select an agent, or create one to start chatting."
              }
            />
          )
        ) : (
          <AgentWorkspace
            agent={selected}
            asideOpen={asideOpen}
            onToggleAside={() => setAsideOpen((open) => !open)}
            messages={messagesByAgent[selected.id] ?? []}
            loading={loadingChat}
            busy={runningByAgent[selected.id] === true || pendingByAgent[selected.id] === true}
            activity={
              runningByAgent[selected.id] === true || pendingByAgent[selected.id] === true
                ? (activityByAgent[selected.id] ?? EMPTY_CHAT_ACTIVITY)
                : null
            }
            hasMore={hasMoreByAgent[selected.id] === true}
            loadingOlder={loadingOlder}
            onLoadOlder={loadOlderMessages}
            onSend={sendContent}
            onConfirmDatabase={selected.role === "owner" ? confirmDatabase : undefined}
            onEdit={editMessage}
            onStop={stopSubmit}
            onFork={forkAt}
            onClear={
              selected.role === "owner" || selected.sharing === "personal" ? clearMessages : undefined
            }
            onError={setError}
            onLoadDocument={loadDocument}
            onSave={async (patch) => {
              await onUpdateAgent(selected.id, patch);
            }}
            onPlacement={async (placement) => {
              await onUpdateAgent(selected.id, placement);
            }}
            onArchived={async (archived) => {
              await onUpdateAgent(selected.id, { archived });
              if (archived) {
                setAgentTriggers(selected.id, EMPTY_AGENT_TRIGGERS);
              }
            }}
            folders={sidebarFolderNames(
              agents.map((agent) => ({
                name: agent.name,
                createdAt: agent.created_at,
                folder: agent.folder,
              })),
            )}
            onDelete={() => handleDeleteAgent(selected.id)}
            onTriggers={(triggers) => setAgentTriggers(selected.id, triggers)}
            editing={editing}
            artifactsEnabled={artifactsEnabled}
          />
        )}
      </Box>
    </IntxShell>
    </>
  );
}
