import { ActionIcon, Alert, Box, Button, Center, Group, Loader, SegmentedControl, Tabs, Text, UnstyledButton } from "@mantine/core";
import { IconChevronLeft, IconChevronRight, IconPointer } from "@tabler/icons-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { focusParts, pickedLabel, pickedPrompt, type PickedPart } from "../../app-runtime/pick";
import { MAX_INTERFACE_PROMPT } from "../../worker/apps/app-source";
import { api, messageOf, wasAborted } from "../api";
import { readAppLocation, updateAppSearch } from "../extension-context";
import { useExtension } from "../extension";
import { ChatPanel, type ChatMessage } from "../chat/ChatPanel";
import { AppFrame, interfaceFrameDoc } from "./AppFrame";
import { applyInputToSearch, inputFromSearch } from "./app-input-url";
import { AgentGrantList, type AgentGrant, type AgentGrantSave } from "./AgentGrantList";
import { ToolGrantList, type ToolGrant, type ToolGrantSave } from "./ToolGrantList";
import { AppPickList, type AppPick } from "./AppPickList";
import { ImportModal } from "../transfer/ImportModal";
import { AppSettings } from "./AppSettings";
import { AppVersions, type AppVersionPick } from "./AppVersions";
import { applyPermalink, permalinkId } from "../permalink";
import type { AppSection } from "../sections";
import { EmptyBody } from "../shell/EmptyBody";
import { InterfaceWorkspace } from "../shell/InterfaceWorkspace";
import { IntxShell } from "../shell/IntxShell";
import { sidebarFolderNames } from "../shell/sidebar-list";
import type { SidebarPlacementValue } from "../shell/SidebarPlacement";
import { useAccent } from "../theme/AccentProvider";

const CodeToolEditor = lazy(() =>
  import("../tools/CodeToolEditor").then((mod) => ({ default: mod.CodeToolEditor })),
);

type StageView = "preview" | "source";
type BuildPane = "chat" | "history";

type AppSummary = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  folder?: string;
  starred?: boolean;
  archived?: boolean;
  role: "owner" | "member";
};

type PagePick = {
  parts: PickedPart[];
  index: number;
  frameIndexes: number[];
};

function messageWithPick(content: string, picked: PagePick | null, source: string): string {
  if (!picked || picked.parts.length === 0) return content;
  const room = MAX_INTERFACE_PROMPT - content.length - 2;
  const prompt = pickedPrompt(picked.parts, picked.index, source, room);
  if (!prompt) return content;
  const full = `${prompt}\n\n${content}`;
  return full.length <= MAX_INTERFACE_PROMPT ? full : content;
}

function sortApps(items: AppSummary[]): AppSummary[] {
  return [...items].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

type AppRecord = AppSummary & {
  prompt: string;
  html: string;
  css: string;
  js: string;
  source: string;
  compiled: string;
  inputSchema: string;
  headVersionId: string | null;
  publicId: string | null;
  editingLocked: boolean;
};

type AppTurnBody = {
  app: AppRecord;
  messages: ChatMessage[];
  versions: AppVersionPick[];
};

type ToolChoice = {
  key: string;
  name: string;
  description: string;
  selected: boolean;
  full: boolean;
  presets: { name: string; key: string; description: string; selected: boolean }[];
};
type AgentChoice = {
  id: string;
  name: string;
  plainLanguage: boolean;
  shared: boolean;
  calls: { name: string; selected: boolean }[];
  fileCalls?: { name: string; selected: boolean }[];
};

function toolGrant(tool: ToolChoice): ToolGrant {
  return {
    key: tool.key,
    name: tool.name,
    description: tool.description,
    full: tool.full,
    presets: tool.presets ?? [],
  };
}

function agentGrant(agent: AgentChoice): AgentGrant {
  return {
    id: agent.id,
    name: agent.name,
    description: agent.shared ? "Shared" : "",
    plainLanguage: agent.plainLanguage,
    calls: agent.calls ?? [],
    fileCalls: agent.fileCalls ?? [],
  };
}

function loadTools(appId: string): Promise<ToolGrant[]> {
  return api<{ tools: ToolChoice[] }>(`/api/apps/${appId}/tools`).then((body) => body.tools.map(toolGrant));
}

function loadAppWorkflows(appId: string): Promise<AppPick[]> {
  return api<{ workflows: { id: string; name: string; description: string; selected: boolean }[] }>(
    `/api/apps/${appId}/workflows`,
  ).then((body) =>
    body.workflows.map((workflow) => ({
      id: workflow.id,
      name: workflow.name,
      description: workflow.description,
      selected: workflow.selected,
    })),
  );
}

function saveAppWorkflows(appId: string, ids: string[]): Promise<AppPick[]> {
  return api<{ workflows: { id: string; name: string; description: string; selected: boolean }[] }>(
    `/api/apps/${appId}/workflows`,
    { method: "PUT", body: JSON.stringify({ ids }) },
  ).then((body) =>
    body.workflows.map((workflow) => ({
      id: workflow.id,
      name: workflow.name,
      description: workflow.description,
      selected: workflow.selected,
    })),
  );
}

function saveTools(appId: string, tools: ToolGrantSave[]): Promise<ToolGrant[]> {
  return api<{ tools: ToolChoice[] }>(`/api/apps/${appId}/tools`, {
    method: "PUT",
    body: JSON.stringify({ tools }),
  }).then((body) => body.tools.map(toolGrant));
}

function loadAgents(appId: string): Promise<AgentGrant[]> {
  return api<{ agents: AgentChoice[] }>(`/api/apps/${appId}/agents`).then((body) =>
    body.agents.map(agentGrant),
  );
}

function saveAgents(appId: string, agents: AgentGrantSave[]): Promise<AgentGrant[]> {
  return api<{ agents: AgentChoice[] }>(`/api/apps/${appId}/agents`, {
    method: "PUT",
    body: JSON.stringify({ agents }),
  }).then((body) => body.agents.map(agentGrant));
}

function appIdFromUrl(): string | null {
  return permalinkId(readAppLocation().search, "i");
}

function setAppInUrl(appId: string | null) {
  updateAppSearch("/apps", (url) => applyPermalink(url, "i", appId));
}

export function AppsPage({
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
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(() => appIdFromUrl());
  const [recordsById, setRecordsById] = useState<Record<string, AppRecord>>({});
  const [messagesById, setMessagesById] = useState<Record<string, ChatMessage[]>>({});
  const [versionsById, setVersionsById] = useState<Record<string, AppVersionPick[]>>({});
  const [runningById, setRunningById] = useState<Record<string, boolean>>({});
  const [loadingChat, setLoadingChat] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asideOpen, setAsideOpen] = useState(true);
  const [importOpen, setImportOpen] = useState(false);
  const [stageView, setStageView] = useState<StageView>("preview");
  const [buildPane, setBuildPane] = useState<BuildPane>("chat");
  const [picking, setPicking] = useState(false);
  const [pagePick, setPagePick] = useState<PagePick | null>(null);
  const creating = useRef(false);
  const selectedIdRef = useRef(selectedId);
  const runningRef = useRef(runningById);
  const messagesRef = useRef(messagesById);
  const submitAbort = useRef<AbortController | null>(null);
  const skipLoad = useRef<string | null>(null);
  const recordsRef = useRef(recordsById);
  const pagePickRef = useRef(pagePick);
  const pickingRef = useRef(picking);
  const resumeOnOpen = useRef(true);
  selectedIdRef.current = selectedId;
  messagesRef.current = messagesById;
  recordsRef.current = recordsById;
  pagePickRef.current = pagePick;
  pickingRef.current = picking;

  function applyTurn(appId: string, body: AppTurnBody) {
    const saved = body.app;
    setApps((current) => {
      const rest = current.filter((item) => item.id !== saved.id);
      return sortApps([...rest, saved]);
    });
    setRecordsById((current) => ({ ...current, [appId]: saved }));
    setMessagesById((current) => ({ ...current, [appId]: body.messages }));
    setVersionsById((current) => ({ ...current, [appId]: body.versions }));
  }

  useEffect(() => {
    if (!active) {
      resumeOnOpen.current = true;
      return;
    }
    if (resumeOnOpen.current) {
      resumeOnOpen.current = false;
      const fromUrl = appIdFromUrl();
      if (fromUrl && fromUrl !== selectedId) {
        setSelectedId(fromUrl);
        setStageView("preview");
        setPicking(false);
        setPagePick(null);
        setError(null);
        return;
      }
    }
    setAppInUrl(selectedId);
  }, [active, selectedId]);

  useEffect(() => {
    api<{ apps: AppSummary[] }>("/api/apps")
      .then((body) => setApps(sortApps(body.apps)))
      .catch((err: unknown) => setError(messageOf(err)))
      .finally(() => setLoading(false));
  }, []);

  function setRunning(appId: string, running: boolean) {
    const next = { ...runningRef.current, [appId]: running };
    runningRef.current = next;
    setRunningById(next);
  }

  useEffect(() => {
    if (!selectedId) {
      setLoadingChat(false);
      return;
    }
    const appId = selectedId;
    if (skipLoad.current === appId) {
      skipLoad.current = null;
      setLoadingChat(false);
      return;
    }
    if (runningRef.current[appId]) {
      setLoadingChat(false);
      return;
    }
    let cancelled = false;
    setLoadingChat(!messagesRef.current[appId]);
    setError(null);
    api<AppTurnBody>(`/api/apps/${appId}?source=apps`)
      .then((body) => {
        if (cancelled || runningRef.current[appId]) return;
        applyTurn(appId, body);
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

  useEffect(() => {
    if (!selectedId || !runningById[selectedId]) return;
    setPicking(false);
  }, [selectedId, runningById]);

  const selectedInputSchema = selectedId ? recordsById[selectedId]?.inputSchema : undefined;
  const selectedUpdatedAt = selectedId ? recordsById[selectedId]?.updatedAt : undefined;
  // Read the parent URL during render when the selected app changes. A lagged
  // useEffect left the previous input on the first paint, and the new frame's
  // setInput effect wrote that stale value back over the URL.
  const frameInput = useMemo(() => {
    if (!selectedId || selectedInputSchema === undefined) return null;
    return inputFromSearch(readAppLocation().search, selectedInputSchema);
  }, [selectedId, selectedInputSchema, selectedUpdatedAt]);

  useEffect(() => {
    if (!picking) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("textarea, input, [contenteditable='true']")) return;
      setPicking(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picking]);

  useEffect(() => {
    setBuildPane("chat");
  }, [selectedId]);

  function selectInterface(id: string | null) {
    setSelectedId(id);
    setStageView("preview");
    setPicking(false);
    setPagePick(null);
    setError(null);
  }

  function clearPagePick() {
    setPicking(false);
    setPagePick(null);
  }

  async function onNewInterface() {
    if (creating.current) return;
    creating.current = true;
    setError(null);
    try {
      const body = await api<{ app: AppRecord }>("/api/apps", {
        method: "POST",
        body: JSON.stringify({}),
      });
      const saved = body.app;
      setApps((current) => sortApps([...current, saved]));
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

  async function onPublic(id: string, enabled: boolean) {
    const body = await api<{ app: AppRecord }>(`/api/apps/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ public: enabled }),
    });
    setRecordsById((current) => {
      const row = current[id];
      if (!row) return current;
      return { ...current, [id]: { ...row, publicId: body.app.publicId ?? null } };
    });
  }

  async function onEditingLocked(id: string, locked: boolean) {
    const body = await api<{ app: AppRecord }>(`/api/apps/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ editingLocked: locked }),
    });
    setRecordsById((current) => {
      const row = current[id];
      if (!row) return current;
      return { ...current, [id]: { ...row, editingLocked: body.app.editingLocked === true } };
    });
    if (locked) {
      setStageView("preview");
      setPicking(false);
      clearPagePick();
    }
  }

  async function onRename(id: string, name: string) {
    const body = await api<{ app: AppRecord }>(`/api/apps/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
    const saved = body.app;
    setApps((current) => current.map((item) => (item.id === id ? { ...item, name: saved.name } : item)));
    setRecordsById((current) => {
      const row = current[id];
      if (!row) return current;
      return { ...current, [id]: { ...row, name: saved.name } };
    });
  }

  async function onArchived(id: string, archived: boolean) {
    const body = await api<{ app: AppRecord }>(`/api/apps/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ archived }),
    });
    const saved = body.app;
    setApps((current) => current.map((item) => (item.id === id ? { ...item, archived: saved.archived === true } : item)));
    setRecordsById((current) => {
      const row = current[id];
      if (!row) return current;
      return { ...current, [id]: { ...row, archived: saved.archived === true } };
    });
  }

  async function onPlacement(id: string, placement: SidebarPlacementValue) {
    const body = await api<{ app: AppRecord }>(`/api/apps/${id}`, {
      method: "PATCH",
      body: JSON.stringify(placement),
    });
    const saved = body.app;
    setApps((current) =>
      current.map((item) =>
        item.id === id
          ? { ...item, folder: saved.folder ?? "", starred: saved.starred === true, archived: saved.archived === true }
          : item,
      ),
    );
    setRecordsById((current) => {
      const row = current[id];
      if (!row) return current;
      return {
        ...current,
        [id]: { ...row, folder: saved.folder ?? "", starred: saved.starred === true },
      };
    });
  }

  async function onSaveSource(id: string, source: string) {
    if (runningRef.current[id]) {
      throw new Error("This app is already running.");
    }
    const body = await api<AppTurnBody>(`/api/apps/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ source }),
    });
    applyTurn(id, body);
    clearPagePick();
    setStageView("preview");
  }

  async function onDelete(id: string) {
    await api(`/api/apps/${id}`, { method: "DELETE" });
    setApps((current) => current.filter((item) => item.id !== id));
    setVersionsById((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    if (selectedIdRef.current === id) selectInterface(null);
  }

  async function onRestoreVersion(versionId: string) {
    const appId = selectedIdRef.current;
    if (!appId || runningRef.current[appId]) return;
    setError(null);
    try {
      const body = await api<AppTurnBody>(
        `/api/apps/${appId}/versions/${versionId}/restore`,
        { method: "POST", body: JSON.stringify({}) },
      );
      applyTurn(appId, body);
      clearPagePick();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function onEdit(messageId: string, content: string) {
    const appId = selectedIdRef.current;
    const trimmed = content.trim();
    if (!appId || !trimmed) {
      const message = "The message could not be sent.";
      setError(message);
      throw new Error(message);
    }
    if (runningRef.current[appId]) {
      const message = "This app is already running.";
      setError(message);
      throw new Error(message);
    }
    setRunning(appId, true);
    setError(null);
    const previous = messagesRef.current[appId] ?? [];
    const index = previous.findIndex((message) => message.id === messageId);
    const optimistic: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: "user",
      content: trimmed,
      createdAt: new Date().toISOString(),
    };
    setMessagesById((current) => ({
      ...current,
      [appId]: [...(index < 0 ? previous : previous.slice(0, index)), optimistic],
    }));
    try {
      const controller = new AbortController();
      submitAbort.current = controller;
      const body = await api<AppTurnBody>(`/api/apps/${appId}/messages`, {
        method: "POST",
        body: JSON.stringify({ content: trimmed, messageId }),
        signal: controller.signal,
      });
      applyTurn(appId, body);
    } catch (err) {
      if (wasAborted(err)) {
        try {
          const body = await api<AppTurnBody>(`/api/apps/${appId}`);
          applyTurn(appId, body);
        } catch {
          setMessagesById((current) => ({ ...current, [appId]: previous }));
        }
        return;
      }
      try {
        const body = await api<AppTurnBody>(`/api/apps/${appId}`);
        applyTurn(appId, body);
      } catch {
        setMessagesById((current) => ({ ...current, [appId]: previous }));
      }
      if (selectedIdRef.current === appId) setError(messageOf(err));
      throw err;
    } finally {
      setRunning(appId, false);
    }
  }

  async function onConfirmDatabase(messageId: string) {
    const appId = selectedIdRef.current;
    if (!appId) return;
    const saved = await api<{ agentId: string; name: string; calls: { name: string }[]; created?: boolean }>(
      `/api/apps/${appId}/database-agent`,
      { method: "POST", body: JSON.stringify({ messageId }) },
    );
    const names = saved.calls.map((call) => call.name).filter(Boolean).join(", ");
    const verb = saved.created === false ? "Updated" : "Created";
    pagePickRef.current = null;
    pickingRef.current = false;
    setPagePick(null);
    setPicking(false);
    await onSend(
      `${verb} agent ${saved.agentId} (${saved.name}). Database calls: ${names}. Write the page with intx.callAgentDb.`,
    );
  }

  async function onSend(content: string) {
    const appId = selectedIdRef.current;
    if (!appId || runningRef.current[appId]) return;
    const picked = pagePickRef.current;
    const source = recordsRef.current[appId]?.source ?? "";
    const message = messageWithPick(content, picked, source);
    if (message.length > MAX_INTERFACE_PROMPT) {
      const error = `Write a message of ${MAX_INTERFACE_PROMPT} characters or fewer.`;
      setError(error);
      throw new Error(error);
    }
    const wasPicking = pickingRef.current;
    setPagePick(null);
    setPicking(false);
    setRunning(appId, true);
    setError(null);
    const optimistic: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: "user",
      content: message,
      createdAt: new Date().toISOString(),
    };
    setMessagesById((current) => ({
      ...current,
      [appId]: [...(current[appId] ?? []), optimistic],
    }));
    try {
      const controller = new AbortController();
      submitAbort.current = controller;
      const body = await api<AppTurnBody>(`/api/apps/${appId}/messages`, {
        method: "POST",
        body: JSON.stringify({ content: message }),
        signal: controller.signal,
      });
      applyTurn(appId, body);
    } catch (err) {
      if (wasAborted(err)) {
        try {
          const body = await api<AppTurnBody>(`/api/apps/${appId}`);
          applyTurn(appId, body);
        } catch {
          setMessagesById((current) => ({
            ...current,
            [appId]: (current[appId] ?? []).filter((message) => message.id !== optimistic.id),
          }));
        }
        return;
      }
      setMessagesById((current) => ({
        ...current,
        [appId]: (current[appId] ?? []).filter((message) => message.id !== optimistic.id),
      }));
      if (selectedIdRef.current !== appId) return;
      if (picked) setPagePick(picked);
      setPicking(wasPicking);
      setError(messageOf(err));
      throw err;
    } finally {
      setRunning(appId, false);
    }
  }

  const record = selectedId ? (recordsById[selectedId] ?? null) : null;
  const summary = selectedId ? apps.find((item) => item.id === selectedId) : undefined;
  const role = record?.role ?? summary?.role;
  const showAside = editing && role === "owner";
  const editingLocked = record?.editingLocked === true;
  const canEditSource = role === "owner" && !editingLocked;
  const showBuildTabs = !editingLocked;
  const versions = selectedId ? (versionsById[selectedId] ?? []) : [];
  const currentVersion = versions.find((version) => version.current);
  const headIsLatest = !currentVersion || currentVersion.id === versions[versions.length - 1]?.id;
  const origin = extension.origin ?? window.location.origin;
  const frame = record ? interfaceFrameDoc(record, origin, accent, frameInput) : null;
  const publicHref = record?.publicId ? `${origin}/pub/${record.publicId}` : "";
  const showSource = canEditSource && stageView === "source";

  return (
    <>
    <ImportModal opened={importOpen} onClose={() => setImportOpen(false)} />
    <IntxShell
      section="apps"
      user={user}
      admin={admin}
      sections={sections}
      apps={apps.map((item) => ({ ...item, running: runningById[item.id] === true }))}
      loadingInterfaces={loading}
      selectedAppId={selectedId}
      onSelectInterface={selectInterface}
      onNewInterface={() => void onNewInterface()}
      onImport={() => setImportOpen(true)}
      editing={editing}
    >
      <Box className={`intx-page ${selectedId ? "intx-page--interface" : "intx-page--empty"}`}>
        {error ? (
          <Alert color="red" title="Something went wrong" m="sm">
            {error}
          </Alert>
        ) : null}
        {selectedId ? (
        <InterfaceWorkspace
          asideOpen={asideOpen}
          aside={
            showAside ? (
            <Tabs
              key={`${selectedId}:${editingLocked ? "locked" : "open"}`}
              defaultValue={editingLocked ? "settings" : "build"}
              keepMounted
              keepMountedMode="display-none"
              className="intx-interface-tabs"
            >
              <div className="intx-interface-aside-bar">
                <Tabs.List>
                  {showBuildTabs ? <Tabs.Tab value="build">Build</Tabs.Tab> : null}
                  <Tabs.Tab value="tools">Tools</Tabs.Tab>
                  <Tabs.Tab value="agents">Agents</Tabs.Tab>
                  <Tabs.Tab value="workflows">Workflows</Tabs.Tab>
                  <Tabs.Tab value="settings">Settings</Tabs.Tab>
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
              {showBuildTabs ? (
              <Tabs.Panel value="build" className="intx-interface-tab">
                <div className={`intx-build-pane${buildPane === "chat" ? "" : " intx-build-pane--hidden"}`}>
                  {!headIsLatest ? (
                    <Text size="xs" c="dimmed" px="sm" pt="xs" className="intx-interface-version-warn">
                      A new message, an edit, or saving the source removes later versions.
                    </Text>
                  ) : null}
                  <ChatPanel
                    key={selectedId}
                    messages={messagesById[selectedId] ?? []}
                    loading={loadingChat}
                    busy={runningById[selectedId] === true}
                    onSend={onSend}
                    onConfirmDatabase={onConfirmDatabase}
                    onEdit={onEdit}
                    onStop={async () => {
                      submitAbort.current?.abort();
                    }}
                    onError={setError}
                    placeholder="Describe the page, or ask for a change…"
                    emptyLabel="Describe the page. Later messages revise it."
                    pick={
                      pagePick
                        ? { labels: pagePick.parts.map((part) => pickedLabel(part)), index: pagePick.index }
                        : null
                    }
                    onPickIndex={(index) =>
                      setPagePick((current) =>
                        current && index >= 0 && index < current.parts.length ? { ...current, index } : current,
                      )
                    }
                    onClearPick={() => setPagePick(null)}
                  />
                  <div className="intx-build-history-link">
                    <UnstyledButton onClick={() => setBuildPane("history")}>
                      <Text size="xs" c="dimmed" span>
                        History
                      </Text>
                    </UnstyledButton>
                  </div>
                </div>
                <div className={`intx-build-pane${buildPane === "history" ? "" : " intx-build-pane--hidden"}`}>
                  <Group gap={4} className="intx-build-history-bar">
                    <UnstyledButton
                      className="intx-build-history-back"
                      onClick={() => setBuildPane("chat")}
                      aria-label="Back to Build"
                    >
                      <IconChevronLeft size={14} stroke={1.5} />
                      <Text size="xs" span>
                        Back
                      </Text>
                    </UnstyledButton>
                    <Text size="xs" c="dimmed" span>
                      History
                    </Text>
                  </Group>
                  <AppVersions
                    versions={versions}
                    disabled={runningById[selectedId] === true}
                    onSelect={(versionId) => void onRestoreVersion(versionId)}
                  />
                </div>
              </Tabs.Panel>
              ) : null}
              <Tabs.Panel value="tools" className="intx-interface-tab">
                <ToolGrantList
                  load={() => loadTools(selectedId)}
                  save={(tools) => saveTools(selectedId, tools)}
                  hint={
                    editingLocked
                      ? "Editing is locked. Tools stay as they are until you turn Editing locked off in Settings."
                      : "Enable tools or presets that can be executed from the current app."
                  }
                  empty="No tools are enabled."
                  disabled={editingLocked}
                  onError={setError}
                />
              </Tabs.Panel>
              <Tabs.Panel value="agents" className="intx-interface-tab">
                <AgentGrantList
                  load={() => loadAgents(selectedId)}
                  save={(agents) => saveAgents(selectedId, agents)}
                  hint={
                    editingLocked
                      ? "Editing is locked. Agents stay as they are until you turn Editing locked off in Settings."
                      : "Enable agents that can be executed from the current app."
                  }
                  empty="No agents are open to you."
                  disabled={editingLocked}
                  onError={setError}
                />
              </Tabs.Panel>
              <Tabs.Panel value="workflows" className="intx-interface-tab">
                <AppPickList
                  load={() => loadAppWorkflows(selectedId)}
                  save={(ids) => saveAppWorkflows(selectedId, ids)}
                  hint={
                    editingLocked
                      ? "Editing is locked. Workflows stay as they are until you turn Editing locked off in Settings."
                      : "Enable workflows that can be executed from the current app."
                  }
                  empty="No workflows are enabled."
                  disabled={editingLocked}
                  onError={setError}
                />
              </Tabs.Panel>
              <Tabs.Panel value="settings" className="intx-interface-tab">
                <AppSettings
                  key={selectedId}
                  appId={selectedId}
                  name={record?.name ?? apps.find((item) => item.id === selectedId)?.name ?? ""}
                  inputSchema={record?.inputSchema ?? ""}
                  publicHref={publicHref}
                  publicReady={record !== null}
                  editingLocked={editingLocked}
                  folder={
                    record?.folder ??
                    apps.find((item) => item.id === selectedId)?.folder ??
                    ""
                  }
                  starred={
                    record?.starred ??
                    apps.find((item) => item.id === selectedId)?.starred ??
                    false
                  }
                  archived={
                    record?.archived ??
                    apps.find((item) => item.id === selectedId)?.archived === true
                  }
                  folders={sidebarFolderNames(apps)}
                  onSave={(name) => onRename(selectedId, name)}
                  onPlacement={(placement) => onPlacement(selectedId, placement)}
                  onArchived={(value) => onArchived(selectedId, value)}
                  onPublic={(enabled) => onPublic(selectedId, enabled)}
                  onEditingLocked={(locked) => onEditingLocked(selectedId, locked)}
                  onDelete={() => onDelete(selectedId)}
                />
              </Tabs.Panel>
            </Tabs>
            ) : undefined
          }
        >
          <Box className={`intx-interface-stage${canEditSource ? " intx-interface-stage--editable" : ""}`}>
            {canEditSource ? (
              <div className="intx-interface-stage-bar">
                <SegmentedControl
                  size="xs"
                  value={stageView}
                  onChange={(next) => {
                    const view = next === "source" ? "source" : "preview";
                    setStageView(view);
                    if (view !== "preview") setPicking(false);
                  }}
                  aria-label="App view"
                  data={[
                    { label: "Preview", value: "preview" },
                    { label: "Source", value: "source" },
                  ]}
                  className="intx-interface-stage-toggle"
                />
                {frame?.theme && !showSource ? (
                  <Button
                    size="xs"
                    variant={picking ? "filled" : "default"}
                    leftSection={<IconPointer size={14} stroke={1.5} />}
                    aria-pressed={picking}
                    aria-label="Select a part of the page"
                    disabled={selectedId ? runningById[selectedId] === true : false}
                    onClick={() => setPicking((on) => !on)}
                  >
                    Select
                  </Button>
                ) : null}
              </div>
            ) : null}
            {showSource && record ? (
              <Suspense
                fallback={
                  <Center className="intx-code-editor-frame">
                    <Loader size="sm" />
                  </Center>
                }
              >
                <CodeToolEditor
                  key={record.id}
                  sourceKey={record.id}
                  code={record.source}
                  editing={editing}
                  locked={runningById[record.id] === true}
                  title="Source"
                  note="Save compiles the source and updates the page."
                  extension="tsx"
                  onSave={(source) => onSaveSource(record.id, source)}
                />
              </Suspense>
            ) : frame && record ? (
              <AppFrame
                appId={record.id}
                title={picking ? `Select a part of ${record.name}` : record.name}
                doc={frame.doc}
                className={`intx-interface-frame${picking ? " intx-interface-frame--pick" : ""}`}
                frameKey={record.updatedAt}
                notifyTheme={frame.theme}
                enablePick={frame.theme}
                picking={picking}
                pickFocus={picking && pagePick ? (pagePick.frameIndexes[pagePick.index] ?? null) : null}
                onPicked={(parts) => {
                  const source = recordsRef.current[record.id]?.source ?? "";
                  setPagePick({ ...focusParts(parts, source), index: 0 });
                }}
                onSetInput={(patch) => {
                  const schema = recordsRef.current[selectedIdRef.current ?? ""]?.inputSchema ?? "";
                  updateAppSearch("/apps", (url) => applyInputToSearch(url, schema, patch));
                }}
              />
            ) : (
              <EmptyBody
                picture="interface"
                sentence={
                  canEditSource
                    ? "The page appears here after the first reply, or write the source."
                    : "The page appears here after the first reply."
                }
              />
            )}
          </Box>
        </InterfaceWorkspace>
        ) : loading ? (
          <Center className="intx-empty-body">
            <Loader size="sm" />
          </Center>
        ) : (
          <EmptyBody
            picture="interface"
            sentence={
              !editing
                ? apps.length === 0
                  ? "No apps yet."
                  : "Select an app."
                : apps.length === 0
                  ? "Create an app, then describe the page."
                  : "Select an app, or create one to start."
            }
          />
        )}
      </Box>
    </IntxShell>
    </>
  );
}
