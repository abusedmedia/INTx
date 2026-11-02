import { ActionIcon, Alert, Box, Center, Loader, Tabs } from "@mantine/core";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, messageOf, wasAborted } from "../api";
import { readAppLocation, updateAppSearch } from "../extension-context";
import { ChatPanel, EMPTY_CHAT_ACTIVITY, type ChatActivity, type ChatMessage } from "../chat/ChatPanel";
import { AppPickList, type AppPick } from "../apps/AppPickList";
import { applyPermalink, permalinkId } from "../permalink";
import type { AppSection } from "../sections";
import { EmptyBody } from "../shell/EmptyBody";
import { IntxShell } from "../shell/IntxShell";
import { AgentSettings, AgentTriggers, type AgentSettingsPatch } from "./AgentSettings";
import type { ResponseField } from "../../response-model";

type User = { email: string; name: string };
type Agent = {
  id: string;
  name: string;
  instructions: string;
  provider: string;
  model: string;
  responseModel: ResponseField[];
  created_at: string;
  role: "owner" | "member";
};

type AgentTool = { key: string; name: string; description: string; selected: boolean; locked?: boolean };

function toolPick(tool: AgentTool): AppPick {
  return {
    id: tool.key,
    name: tool.name,
    description: tool.locked ? "Included for every agent." : "",
    selected: tool.selected,
    locked: tool.locked === true,
  };
}

function loadAgentTools(agentId: string): Promise<AppPick[]> {
  return api<{ tools: AgentTool[] }>(`/api/agents/${agentId}/tools`).then((body) => body.tools.map(toolPick));
}

function saveAgentTools(agentId: string, ids: string[]): Promise<AppPick[]> {
  return api<{ tools: AgentTool[] }>(`/api/agents/${agentId}/tools`, {
    method: "PUT",
    body: JSON.stringify({ keys: ids }),
  }).then((body) => body.tools.map(toolPick));
}

function agentIdFromUrl(): string | null {
  return permalinkId(readAppLocation().search, "a");
}

function setAgentInUrl(agentId: string | null) {
  updateAppSearch("/agents", (url) => applyPermalink(url, "a", agentId));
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

  async function onNewAgent(onCreated?: (agent: Agent) => void) {
    setError(null);
    const body = await api<{ agent: Agent }>("/api/agents", {
      method: "POST",
      body: JSON.stringify({}),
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

  async function onUpdateAgent(agentId: string, patch: AgentSettingsPatch) {
    setError(null);
    const body = await api<{ agent: Agent }>(`/api/agents/${agentId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    mergeAgent(body.agent);
    return body.agent;
  }

  const mergeAgent = useCallback((agent: Agent) => {
    setAgents((prev) => prev.map((row) => (row.id === agent.id ? agent : row)));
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
    onNewAgent,
    onDeleteAgent,
    onUpdateAgent,
  };
}

function AgentWorkspace({
  agent,
  asideOpen,
  onToggleAside,
  messages,
  loading,
  busy,
  activity,
  onSend,
  onEdit,
  onStop,
  onFork,
  onClear,
  onError,
  onSave,
  onDelete,
  editing,
}: {
  agent: Agent;
  asideOpen: boolean;
  onToggleAside: () => void;
  messages: ChatMessage[];
  loading: boolean;
  busy: boolean;
  activity: ChatActivity | null;
  onSend: (content: string) => Promise<void>;
  onEdit: (messageId: string, content: string) => Promise<void>;
  onStop: () => Promise<void>;
  onFork: (messageId: string) => Promise<void>;
  onClear: () => Promise<void>;
  onError: (message: string | null) => void;
  onSave: (patch: AgentSettingsPatch) => Promise<void>;
  onDelete: () => Promise<void>;
  editing: boolean;
}) {
  const chat = (
    <ChatPanel
      key={agent.id}
      messages={messages}
      loading={loading}
      busy={busy}
      activity={activity}
      onSend={onSend}
      onEdit={onEdit}
      onStop={onStop}
      onFork={onFork}
      onClear={onClear}
      onError={onError}
      emptyPicture="agent"
      useSkills
      useApps
    />
  );
  if (agent.role === "member" || !editing) return chat;
  return (
    <Box className="intx-interface-workspace">
      <Box className="intx-interface-stage intx-interface-stage--chat">{chat}</Box>
      <Box className={`intx-interface-aside${asideOpen ? "" : " intx-interface-aside--collapsed"}`}>
        <Tabs
          key={agent.id}
          defaultValue="settings"
          keepMounted
          keepMountedMode="display-none"
          className="intx-interface-tabs"
        >
          <div className="intx-interface-aside-bar">
            <Tabs.List>
              <Tabs.Tab value="settings">Settings</Tabs.Tab>
              <Tabs.Tab value="tools">Tools</Tabs.Tab>
              <Tabs.Tab value="triggers">Triggers</Tabs.Tab>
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
            <AgentSettings agent={agent} onSave={onSave} onDelete={onDelete} />
          </Tabs.Panel>
          <Tabs.Panel value="tools" className="intx-interface-tab">
            <AppPickList
              load={() => loadAgentTools(agent.id)}
              save={(ids) => saveAgentTools(agent.id, ids)}
              hint="Checked tools are the ones this agent can call. A tool with Function on is included for every agent. Only tools enabled in Tools are listed."
              empty="No tools are enabled."
              onError={onError}
            />
          </Tabs.Panel>
          <Tabs.Panel value="triggers" className="intx-interface-tab">
            <AgentTriggers agentId={agent.id} />
          </Tabs.Panel>
        </Tabs>
      </Box>
    </Box>
  );
}

export function AgentsPage({
  user,
  admin,
  sections,
  editing,
  active,
}: {
  user: User;
  admin: boolean;
  sections: AppSection[];
  editing: boolean;
  active: boolean;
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
  } = useAgents();
  const [selectedId, setSelectedId] = useState<string | null>(() => agentIdFromUrl());
  const [messagesByAgent, setMessagesByAgent] = useState<Record<string, ChatMessage[]>>({});
  const [runningByAgent, setRunningByAgent] = useState<Record<string, boolean>>({});
  const [activityByAgent, setActivityByAgent] = useState<Record<string, ChatActivity | null>>({});
  const [pendingByAgent, setPendingByAgent] = useState<Record<string, boolean>>({});
  const [loadingChat, setLoadingChat] = useState(false);
  const [asideOpen, setAsideOpen] = useState(true);
  const selectedIdRef = useRef(selectedId);
  const runningRef = useRef(runningByAgent);
  const pendingRef = useRef(pendingByAgent);
  const stoppingRef = useRef(false);
  const submitAbort = useRef<AbortController | null>(null);
  const submitRequest = useRef<Promise<unknown> | null>(null);
  const messagesRef = useRef(messagesByAgent);
  selectedIdRef.current = selectedId;
  messagesRef.current = messagesByAgent;

  const selected = agents.find((agent) => agent.id === selectedId) ?? null;

  useEffect(() => {
    if (!active) return;
    setAgentInUrl(selectedId);
  }, [active, selectedId]);

  useEffect(() => {
    if (loadingAgents || agents.length === 0) return;
    if (active) {
      const fromUrl = agentIdFromUrl();
      if (fromUrl && agents.some((agent) => agent.id === fromUrl)) {
        setSelectedId(fromUrl);
        return;
      }
    }
    if (selectedId && agents.some((agent) => agent.id === selectedId)) return;
    if (agents.length === 1) selectAgent(agents[0].id);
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
    api<{ agent: Agent; messages: ChatMessage[]; running: boolean; activity?: ChatActivity | null }>(
      `/api/agents/${agentId}/messages`,
    )
      .then((body) => {
        if (cancelled || pendingRef.current[agentId] || stoppingRef.current) return;
        setMessagesByAgent((current) => ({ ...current, [agentId]: body.messages }));
        setRunning(agentId, body.running === true);
        setActivity(agentId, body.running ? activityOf(body.activity) : null);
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
      const body = await api<{ messages: ChatMessage[]; running: boolean; activity?: ChatActivity | null }>(
        `/api/agents/${agentId}/messages`,
      );
      if (cancelled || pendingRef.current[agentId] || stoppingRef.current) return;
      const previous = messagesRef.current[agentId] ?? [];
      const next = body.messages;
      const lastPrevious = previous[previous.length - 1];
      const lastNext = next[next.length - 1];
      const changed =
        previous.length !== next.length ||
        lastPrevious?.id !== lastNext?.id ||
        lastPrevious?.content !== lastNext?.content ||
        lastPrevious?.thought !== lastNext?.thought ||
        JSON.stringify(lastPrevious?.steps ?? []) !== JSON.stringify(lastNext?.steps ?? []);
      if (changed) setMessagesByAgent((current) => ({ ...current, [agentId]: next }));
      if ((runningRef.current[agentId] === true) !== (body.running === true)) {
        setRunning(agentId, body.running === true);
      }
      setActivity(agentId, body.running ? activityOf(body.activity) : null);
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

  async function handleNewAgent() {
    try {
      await onNewAgent((agent) => selectAgent(agent.id));
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function handleDeleteAgent(agentId: string) {
    await onDeleteAgent(agentId);
    if (selectedIdRef.current === agentId) selectAgent(null);
  }

  async function forkAt(messageId: string) {
    const agentId = selectedIdRef.current;
    if (!agentId) return;
    const body = await api<{ agent: Agent; messages: ChatMessage[] }>(`/api/agents/${agentId}/fork`, {
      method: "POST",
      body: JSON.stringify({ messageId }),
    });
    addAgent(body.agent);
    setMessagesByAgent((current) => ({ ...current, [body.agent.id]: body.messages }));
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
      const body = await api<{ messages: ChatMessage[] }>(`/api/agents/${agentId}/messages`, {
        method: "DELETE",
      });
      setMessagesByAgent((current) => ({ ...current, [agentId]: body.messages }));
    } finally {
      setPending(agentId, false);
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
    const request = api<{ messages: ChatMessage[]; running: boolean }>(`/api/agents/${agentId}/messages`, {
      method: "POST",
      body: JSON.stringify({ content: trimmed, messageId }),
      signal: controller.signal,
    });
    submitRequest.current = request;
    try {
      const body = await request;
      setMessagesByAgent((current) => ({ ...current, [agentId]: body.messages }));
      setRunning(agentId, body.running === true);
    } catch (err) {
      if (wasAborted(err) || stoppingRef.current) return;
      try {
        const body = await api<{ messages: ChatMessage[]; running: boolean }>(`/api/agents/${agentId}/messages`);
        setMessagesByAgent((current) => ({ ...current, [agentId]: body.messages }));
        setRunning(agentId, body.running === true);
      } catch {
        setMessagesByAgent((current) => ({ ...current, [agentId]: previous }));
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
    const body = await api<{ messages: ChatMessage[] }>(`/api/agents/${agentId}/stop`, { method: "POST" });
    setMessagesByAgent((current) => ({ ...current, [agentId]: body.messages }));
    setRunning(agentId, false);
    setActivity(agentId, null);
  }

  async function sendContent(content: string) {
    const agentId = selectedIdRef.current;
    const trimmed = content.trim();
    if (!agentId || !trimmed || pendingRef.current[agentId] || runningRef.current[agentId]) return;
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
    };
    setMessagesByAgent((current) => ({
      ...current,
      [agentId]: [...(current[agentId] ?? []), optimistic],
    }));
    const controller = new AbortController();
    submitAbort.current = controller;
    const request = api<{ messages: ChatMessage[]; running: boolean }>(`/api/agents/${agentId}/messages`, {
      method: "POST",
      body: JSON.stringify({ content: trimmed }),
      signal: controller.signal,
    });
    submitRequest.current = request;
    try {
      const body = await request;
      setMessagesByAgent((current) => ({ ...current, [agentId]: body.messages }));
      setRunning(agentId, body.running === true);
    } catch (err) {
      if (wasAborted(err) || stoppingRef.current) return;
      try {
        const body = await api<{ messages: ChatMessage[]; running: boolean }>(`/api/agents/${agentId}/messages`);
        setMessagesByAgent((current) => ({ ...current, [agentId]: body.messages }));
        setRunning(agentId, body.running === true);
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
    <IntxShell
      section="agents"
      user={user}
      admin={admin}
      sections={sections}
      agents={agents.map((agent) => ({
        ...agent,
        createdAt: agent.created_at,
        running: runningByAgent[agent.id] === true || pendingByAgent[agent.id] === true,
      }))}
      loadingAgents={loadingAgents}
      selectedAgentId={selectedId}
      onSelectAgent={selectAgent}
      onNewAgent={handleNewAgent}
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
            onSend={sendContent}
            onEdit={editMessage}
            onStop={stopSubmit}
            onFork={forkAt}
            onClear={clearMessages}
            onError={setError}
            onSave={async (patch) => {
              await onUpdateAgent(selected.id, patch);
            }}
            onDelete={() => handleDeleteAgent(selected.id)}
            editing={editing}
          />
        )}
      </Box>
    </IntxShell>
  );
}
