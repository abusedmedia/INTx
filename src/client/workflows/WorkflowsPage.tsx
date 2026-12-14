import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Collapse,
  Group,
  NumberInput,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Checkbox,
  Tabs,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChevronUp,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { api, messageOf, wasAborted } from "../api";
import { ChatPanel, type ChatMessage } from "../chat/ChatPanel";
import { readAppLocation, updateAppSearch } from "../extension-context";
import type { AppSection } from "../sections";
import { EmptyBody } from "../shell/EmptyBody";
import { InterfaceWorkspace } from "../shell/InterfaceWorkspace";
import { IntxShell } from "../shell/IntxShell";
import { ImportModal } from "../transfer/ImportModal";
import { sidebarFolderNames } from "../shell/sidebar-list";
import { SidebarPlacementFields, type SidebarPlacementValue } from "../shell/SidebarPlacement";
import { CodeField } from "../tools/CodeField";
import { downloadExport, exportFileName } from "../transfer/download";
import { EMPTY_AGENT_TRIGGERS, type AgentTriggerFlags } from "../../agent-triggers";
import { activeTriggerLabels, archiveTriggersPrompt, hasActiveTriggers } from "../archive-triggers";
import { ArchiveTriggersModal } from "../shell/ArchiveTriggersModal";
import { WorkflowTriggers } from "./WorkflowTriggers";

type User = { email: string; name: string };

type StepDraft = {
  id: string;
  name: string;
  kind: "call" | "foreach" | "sleep";
  toolKey: string;
  agentId: string;
  callName: string;
  callKind: "" | "files";
  workflowId: string;
  sleepMs: string;
  args: string;
  retries: number;
  foreachItems: string;
  foreachSteps: StepDraft[];
};

type WorkflowStep = {
  id: string;
  name: string;
  toolKey: string;
  agentId?: string;
  callName?: string;
  callKind?: "database" | "files";
  workflowId?: string;
  sleepMs?: string;
  foreachItems?: string;
  foreachSteps?: WorkflowStep[];
  args: unknown;
  retries: number;
};

type WorkflowRecord = {
  id: string;
  name: string;
  description: string;
  inputSchema: string;
  steps: WorkflowStep[];
  outputMap: string;
  enabled: boolean;
  folder: string;
  starred: boolean;
  archived: boolean;
  testInput?: string;
  createdAt: string;
  updatedAt: string;
  triggers?: AgentTriggerFlags;
};

type JobStep = {
  id: string;
  name: string;
  toolKey: string;
  agentId?: string;
  callName?: string;
  status: string;
  input: unknown;
  output: unknown;
  error: string | null;
};

type JobRecord = {
  id: string;
  status: string;
  trigger: string;
  input: unknown;
  output: unknown;
  error: string | null;
  steps: JobStep[];
  createdAt: string;
  finishedAt: string | null;
};

type ToolChoice = { key: string; name: string; description: string };
type DatabaseChoice = { agentId: string; agentName: string; callName: string; label: string };
type StepRun = { status: string; output: unknown; error: string | null };

function testInputText(value: string | undefined): string {
  const text = value ?? "";
  return text.trim() ? text : "{\n}\n";
}

function jsonBlock(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? "";
  } catch {
    return "";
  }
}

function parseJsonObject(text: string, emptyMessage: string): unknown {
  try {
    return JSON.parse(text || "{}") as unknown;
  } catch {
    throw new Error(emptyMessage);
  }
}

function priorFromJob(job: JobRecord | null): Record<string, unknown> {
  const prior: Record<string, unknown> = {};
  if (!job) return prior;
  for (const step of job.steps) {
    if (step.status === "done") prior[step.id] = step.output;
  }
  return prior;
}

function chatTestNote(
  job: JobRecord | null,
  previews: Record<string, StepRun>,
  testInput: string,
): unknown | undefined {
  const steps: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  if (job) {
    for (const step of job.steps) {
      seen.add(step.id);
      const preview = previews[step.id];
      steps.push({
        id: step.id,
        name: step.name,
        status: preview?.status ?? step.status,
        input: step.input,
        output: preview ? preview.output : step.output,
        error: preview ? preview.error : step.error,
      });
    }
  }
  for (const [id, preview] of Object.entries(previews)) {
    if (seen.has(id)) continue;
    steps.push({ id, status: preview.status, output: preview.output, error: preview.error });
  }
  if (!job && steps.length === 0) return undefined;
  let input: unknown = job?.input;
  if (!job) {
    try {
      input = JSON.parse(testInput || "{}") as unknown;
    } catch {
      input = undefined;
    }
  }
  return {
    ...(input !== undefined ? { input } : {}),
    ...(job ? { status: job.status, error: job.error, output: job.output } : {}),
    ...(steps.length > 0 ? { steps } : {}),
  };
}

function runForStep(job: JobRecord | null, stepId: string): StepRun | null {
  if (!job) return null;
  const direct = job.steps.find((step) => step.id === stepId);
  if (direct) return { status: direct.status, output: direct.output, error: direct.error };
  for (const step of job.steps) {
    const output = step.output;
    if (!output || typeof output !== "object" || Array.isArray(output) || !("items" in output)) continue;
    const items = (output as { items?: unknown }).items;
    if (!Array.isArray(items)) continue;
    const found: { index: number; output: unknown }[] = [];
    for (const item of items) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const row = item as { index?: unknown; steps?: unknown };
      if (!row.steps || typeof row.steps !== "object" || Array.isArray(row.steps)) continue;
      const steps = row.steps as Record<string, unknown>;
      if (!(stepId in steps)) continue;
      found.push({ index: typeof row.index === "number" ? row.index : found.length, output: steps[stepId] });
    }
    if (found.length === 1) return { status: "done", output: found[0]?.output ?? null, error: null };
    if (found.length > 1) return { status: "done", output: found, error: null };
  }
  return null;
}

function stepsPayload(drafts: StepDraft[]): { steps: Record<string, unknown>[] } | { error: string } {
  try {
    return { steps: drafts.map(payloadFromDraft) };
  } catch {
    return { error: "Each step's arguments must be JSON." };
  }
}

function newStepId(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return `s_${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function stepTarget(step: Pick<StepDraft, "toolKey" | "agentId" | "callName" | "callKind" | "workflowId">): string {
  if (step.workflowId) return `workflow:${step.workflowId}`;
  if (step.agentId && step.callKind === "files") return `agentfile:${step.agentId}:${step.callName}`;
  if (step.agentId) return `agentdb:${step.agentId}:${step.callName}`;
  return step.toolKey;
}

function applyStepTarget(
  value: string | null,
): Pick<StepDraft, "toolKey" | "agentId" | "callName" | "callKind" | "workflowId"> {
  const empty = { toolKey: "", agentId: "", callName: "", callKind: "" as const, workflowId: "" };
  if (!value) return empty;
  if (value.startsWith("workflow:")) {
    return { ...empty, workflowId: value.slice("workflow:".length) };
  }
  if (value.startsWith("agentfile:") || value.startsWith("agentdb:")) {
    const files = value.startsWith("agentfile:");
    const rest = value.slice(files ? "agentfile:".length : "agentdb:".length);
    const split = rest.indexOf(":");
    if (split < 0) return empty;
    return {
      ...empty,
      agentId: rest.slice(0, split),
      callName: rest.slice(split + 1),
      callKind: files ? "files" : "",
    };
  }
  return { ...empty, toolKey: value };
}

function stepLabel(
  step: {
    toolKey: string;
    agentId?: string;
    callName?: string;
    callKind?: string;
    workflowId?: string;
    sleepMs?: string;
    foreachItems?: string;
    foreachSteps?: readonly unknown[];
  },
  tools: ToolChoice[],
  databaseCalls: DatabaseChoice[],
  fileCalls: DatabaseChoice[],
  workflows: WorkflowRecord[],
): string {
  if (typeof step.sleepMs === "string" && !step.foreachItems) {
    return `sleep · ${step.sleepMs}`;
  }
  if (typeof step.foreachItems === "string") {
    const count = step.foreachSteps?.length ?? 0;
    return `for each · ${count} step${count === 1 ? "" : "s"}`;
  }
  if (step.workflowId) {
    return workflows.find((workflow) => workflow.id === step.workflowId)?.name ?? "Workflow";
  }
  if (step.agentId) {
    const choices = step.callKind === "files" ? fileCalls : databaseCalls;
    const found = choices.find((item) => item.agentId === step.agentId && item.callName === (step.callName ?? ""));
    return found?.label ?? `${step.agentId}${step.callName ? ` · ${step.callName}` : ""}`;
  }
  return tools.find((tool) => tool.key === step.toolKey)?.name ?? step.toolKey;
}

function workflowSelectData(
  workflows: WorkflowRecord[],
  excludeId: string | null,
  selectedWorkflowId: string,
): { value: string; label: string }[] {
  return workflows
    .filter((workflow) => {
      if (workflow.id === excludeId) return false;
      if (workflow.id === selectedWorkflowId) return true;
      return !workflow.archived && workflow.enabled;
    })
    .map((workflow) => ({ value: `workflow:${workflow.id}`, label: workflow.name }));
}

function emptyCallDraft(name: string, tools: ToolChoice[], databaseCalls: DatabaseChoice[]): StepDraft {
  const firstTool = tools[0];
  const firstDb = databaseCalls[0];
  const target = firstTool
    ? { toolKey: firstTool.key, agentId: "", callName: "", callKind: "" as const, workflowId: "" }
    : firstDb
      ? { toolKey: "", agentId: firstDb.agentId, callName: firstDb.callName, callKind: "" as const, workflowId: "" }
      : { toolKey: "", agentId: "", callName: "", callKind: "" as const, workflowId: "" };
  return {
    id: newStepId(),
    name,
    kind: "call",
    ...target,
    args: "{}",
    retries: 1,
    sleepMs: "",
    foreachItems: "",
    foreachSteps: [],
  };
}

function emptySleepDraft(name: string): StepDraft {
  return {
    id: newStepId(),
    name,
    kind: "sleep",
    toolKey: "",
    agentId: "",
    callName: "",
    callKind: "",
    workflowId: "",
    sleepMs: "1000",
    args: "{}",
    retries: 0,
    foreachItems: "",
    foreachSteps: [],
  };
}

function draftFromStep(step: WorkflowStep): StepDraft {
  if (typeof step.foreachItems === "string") {
    return {
      id: step.id,
      name: step.name,
      kind: "foreach",
      toolKey: "",
      agentId: "",
      callName: "",
      callKind: "",
      workflowId: "",
      sleepMs: "",
      args: "{}",
      retries: 0,
      foreachItems: step.foreachItems,
      foreachSteps: (step.foreachSteps ?? []).map(draftFromStep),
    };
  }
  if (typeof step.sleepMs === "string") {
    return {
      id: step.id,
      name: step.name,
      kind: "sleep",
      toolKey: "",
      agentId: "",
      callName: "",
      callKind: "",
      workflowId: "",
      sleepMs: step.sleepMs,
      args: "{}",
      retries: 0,
      foreachItems: "",
      foreachSteps: [],
    };
  }
  return {
    id: step.id,
    name: step.name,
    kind: "call",
    toolKey: step.toolKey,
    agentId: step.agentId ?? "",
    callName: step.callName ?? "",
    callKind: step.callKind === "files" ? "files" : "",
    workflowId: step.workflowId ?? "",
    args: JSON.stringify(step.args ?? {}, null, 2),
    retries: step.retries,
    sleepMs: "",
    foreachItems: "",
    foreachSteps: [],
  };
}

function draftsFrom(workflow: WorkflowRecord): StepDraft[] {
  return workflow.steps.map(draftFromStep);
}

function moveStepDrafts(steps: StepDraft[], index: number, direction: -1 | 1): StepDraft[] {
  const target = index + direction;
  if (target < 0 || target >= steps.length) return steps;
  const next = [...steps];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

function payloadFromDraft(step: StepDraft): Record<string, unknown> {
  if (step.kind === "sleep") {
    return {
      id: step.id,
      name: step.name.trim() || "Sleep",
      toolKey: "",
      sleepMs: step.sleepMs.trim(),
      args: {},
      retries: 0,
    };
  }
  if (step.kind === "foreach") {
    return {
      id: step.id,
      name: step.name.trim() || "For each",
      toolKey: "",
      args: {},
      retries: 0,
      foreachItems: step.foreachItems.trim(),
      foreachSteps: step.foreachSteps.map(payloadFromDraft),
    };
  }
  return {
    id: step.id,
    name: step.name.trim() || "Step",
    toolKey: step.agentId || step.workflowId ? "" : step.toolKey,
    ...(step.workflowId
      ? { workflowId: step.workflowId }
      : step.agentId
        ? { agentId: step.agentId, callName: step.callName, ...(step.callKind === "files" ? { callKind: "files" as const } : {}) }
        : {}),
    args: JSON.parse(step.args || "{}") as unknown,
    retries: step.retries,
  };
}

export function WorkflowsPage({
  user,
  admin,
  sections,
  editing,
}: {
  user: User;
  admin: boolean;
  sections: AppSection[];
  editing: boolean;
}) {
  const [workflows, setWorkflows] = useState<WorkflowRecord[]>([]);
  const [tools, setTools] = useState<ToolChoice[]>([]);
  const [databaseCalls, setDatabaseCalls] = useState<DatabaseChoice[]>([]);
  const [fileCalls, setFileCalls] = useState<DatabaseChoice[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [triggersRevision, setTriggersRevision] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asideOpen, setAsideOpen] = useState(true);
  const [importOpen, setImportOpen] = useState(false);
  const [steps, setSteps] = useState<StepDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [testInput, setTestInput] = useState("{\n}\n");
  const [testReadyId, setTestReadyId] = useState<string | null>(null);
  const pendingTest = useRef<{ id: string; text: string } | null>(null);
  const [job, setJob] = useState<JobRecord | null>(null);
  const [running, setRunning] = useState(false);
  const [stoppingJob, setStoppingJob] = useState(false);
  const [previews, setPreviews] = useState<Record<string, StepRun>>({});
  const [testingId, setTestingId] = useState<string | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [messagesById, setMessagesById] = useState<Record<string, ChatMessage[]>>({});
  const [loadingChat, setLoadingChat] = useState(false);
  const [runningById, setRunningById] = useState<Record<string, boolean>>({});
  const selectedIdRef = useRef(selectedId);
  const messagesRef = useRef(messagesById);
  const runningRef = useRef<Record<string, boolean>>({});
  const submitAbort = useRef<AbortController | null>(null);
  selectedIdRef.current = selectedId;
  messagesRef.current = messagesById;

  const selected = workflows.find((workflow) => workflow.id === selectedId) ?? null;

  useEffect(() => {
    let cancel = false;
    Promise.all([
      api<{ workflows: WorkflowRecord[] }>("/api/workflows"),
      api<{ tools: ToolChoice[]; databaseCalls: DatabaseChoice[]; fileCalls?: DatabaseChoice[] }>("/api/workflows/tools"),
    ])
      .then(([body, toolBody]) => {
        if (cancel) return;
        setWorkflows(body.workflows);
        setTools(toolBody.tools);
        setDatabaseCalls(toolBody.databaseCalls ?? []);
        setFileCalls(toolBody.fileCalls ?? []);
        const id = new URLSearchParams(readAppLocation().search).get("w");
        setSelectedId(id && body.workflows.some((workflow) => workflow.id === id) ? id : (body.workflows[0]?.id ?? null));
      })
      .catch((err: unknown) => {
        if (!cancel) setError(messageOf(err));
      })
      .finally(() => {
        if (!cancel) setLoaded(true);
      });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    if (!selected) return;
    setSteps(draftsFrom(selected));
    setTestInput(testInputText(selected.testInput));
    setTestReadyId(selected.id);
    setJob(null);
    setPreviews({});
    setFreshId(null);
    updateAppSearch("/workflows", (url) => {
      url.searchParams.set("w", selected.id);
    });
  }, [selected?.id]);

  useEffect(() => {
    if (!selected || testReadyId !== selected.id) return;
    const stored = testInputText(selected.testInput);
    if (testInput === stored) {
      pendingTest.current = null;
      return;
    }
    pendingTest.current = { id: selected.id, text: testInput };
    const id = selected.id;
    const handle = window.setTimeout(() => {
      const next = pendingTest.current;
      if (!next || next.id !== id) return;
      pendingTest.current = null;
      void persistTestInput(id, next.text);
    }, 500);
    return () => window.clearTimeout(handle);
  }, [testInput, testReadyId, selected?.id, selected?.testInput]);

  useEffect(() => {
    const id = selected?.id;
    return () => {
      const next = pendingTest.current;
      if (!next || next.id !== id) return;
      pendingTest.current = null;
      void persistTestInput(next.id, next.text);
    };
  }, [selected?.id]);

  useEffect(() => {
    if (!job || job.status !== "running" || !selected) return;
    let cancel = false;
    const timer = window.setInterval(() => {
      void api<{ job: JobRecord }>(`/api/workflows/${selected.id}/jobs/${job.id}`)
        .then((body) => {
          if (!cancel) setJob(body.job);
        })
        .catch(() => undefined);
    }, 1000);
    return () => {
      cancel = true;
      window.clearInterval(timer);
    };
  }, [job?.id, job?.status, selected?.id]);

  useEffect(() => {
    if (!selectedId || !editing) {
      setLoadingChat(false);
      return;
    }
    const id = selectedId;
    if (runningRef.current[id]) {
      setLoadingChat(false);
      return;
    }
    let cancelled = false;
    setLoadingChat(!messagesRef.current[id]);
    api<{ messages: ChatMessage[] }>(`/api/workflows/${id}/messages`)
      .then((body) => {
        if (cancelled || runningRef.current[id]) return;
        setMessagesById((current) => ({ ...current, [id]: body.messages }));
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
  }, [selectedId, editing]);

  function select(id: string) {
    setSelectedId(id);
    setError(null);
  }

  async function create() {
    setError(null);
    try {
      const body = await api<{ workflow: WorkflowRecord }>("/api/workflows", { method: "POST", body: "{}" });
      setWorkflows((current) => [...current, body.workflow]);
      setSelectedId(body.workflow.id);
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function saveSteps(): Promise<string | null> {
    if (!selected || !editing) return "Editing is not open for this section.";
    const payload = stepsPayload(steps);
    if ("error" in payload) {
      setError(payload.error);
      return payload.error;
    }
    setSaving(true);
    setError(null);
    try {
      const body = await api<{ workflow: WorkflowRecord }>(`/api/workflows/${selected.id}`, {
        method: "PATCH",
        body: JSON.stringify({ steps: payload.steps }),
      });
      setWorkflows((current) => current.map((workflow) => (workflow.id === body.workflow.id ? body.workflow : workflow)));
      return null;
    } catch (err) {
      const message = messageOf(err);
      setError(message);
      return message;
    } finally {
      setSaving(false);
    }
  }

  async function persistTestInput(id: string, text: string) {
    try {
      const body = await api<{ workflow: WorkflowRecord }>(`/api/workflows/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ testInput: text }),
      });
      setWorkflows((current) =>
        current.map((workflow) =>
          workflow.id === id ? { ...workflow, testInput: text, updatedAt: body.workflow.updatedAt } : workflow,
        ),
      );
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function saveSettings(patch: Record<string, unknown>) {
    if (!selected || !editing) return;
    setError(null);
    const body = await api<{ workflow: WorkflowRecord }>(`/api/workflows/${selected.id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    setWorkflows((current) => current.map((workflow) => (workflow.id === body.workflow.id ? body.workflow : workflow)));
  }

  async function remove() {
    if (!selected || !editing) return;
    if (!window.confirm(`Delete ${selected.name}?`)) return;
    await api(`/api/workflows/${selected.id}`, { method: "DELETE" });
    setMessagesById((current) => {
      const next = { ...current };
      delete next[selected.id];
      return next;
    });
    const next = workflows.filter((workflow) => workflow.id !== selected.id);
    setWorkflows(next);
    setSelectedId(next[0]?.id ?? null);
  }

  async function stopJob() {
    if (!selected || !job || job.status !== "running") return;
    if (!window.confirm("Mark this job as stopped? Use this when the platform job ended but the status stayed on running.")) {
      return;
    }
    setStoppingJob(true);
    setError(null);
    try {
      const body = await api<{ job: JobRecord }>(`/api/workflows/${selected.id}/jobs/${job.id}/stop`, { method: "POST" });
      setJob(body.job);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setStoppingJob(false);
    }
  }

  async function runTest() {
    if (!selected) return;
    setRunning(true);
    setError(null);
    setPreviews({});
    try {
      if (editing) {
        const problem = await saveSteps();
        if (problem) return;
      }
      const input = parseJsonObject(testInput, "Send the input as a JSON object.");
      pendingTest.current = null;
      void persistTestInput(selected.id, testInput);
      const started = await api<{ jobId: string }>(`/api/workflows/${selected.id}/jobs`, {
        method: "POST",
        body: JSON.stringify({ input }),
      });
      const body = await api<{ job: JobRecord }>(`/api/workflows/${selected.id}/jobs/${started.jobId}`);
      setJob(body.job);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setRunning(false);
    }
  }

  async function testStep(step: StepDraft, loop?: { item: string; index: number }) {
    if (!selected) return;
    setTestingId(step.id);
    setError(null);
    try {
      if (editing) {
        const problem = await saveSteps();
        if (problem) return;
      }
      const input = parseJsonObject(testInput, "Send the input as a JSON object.");
      const item = loop ? parseJsonObject(loop.item, "Send the item as JSON.") : undefined;
      const body = await api<{ input: unknown; output: unknown }>(`/api/workflows/${selected.id}/steps/test`, {
        method: "POST",
        body: JSON.stringify({
          stepId: step.id,
          input,
          prior: priorFromJob(job),
          ...(loop ? { item, index: loop.index } : {}),
        }),
      });
      setPreviews((current) => ({ ...current, [step.id]: { status: "done", output: body.output, error: null } }));
    } catch (err) {
      setPreviews((current) => ({
        ...current,
        [step.id]: { status: "error", output: null, error: messageOf(err) },
      }));
    } finally {
      setTestingId(null);
    }
  }

  function runFor(id: string): StepRun | null {
    return previews[id] ?? runForStep(job, id);
  }

  function setChatRunning(id: string, running: boolean) {
    runningRef.current[id] = running;
    setRunningById((current) => ({ ...current, [id]: running }));
  }

  function applyTurn(id: string, body: { workflow: WorkflowRecord; messages: ChatMessage[]; stepsChanged: boolean }) {
    setMessagesById((current) => ({ ...current, [id]: body.messages }));
    setWorkflows((current) => current.map((workflow) => (workflow.id === body.workflow.id ? body.workflow : workflow)));
    if (body.stepsChanged && selectedIdRef.current === id) setSteps(draftsFrom(body.workflow));
  }

  async function onEdit(messageId: string, content: string) {
    const id = selectedIdRef.current;
    const trimmed = content.trim();
    if (!id || !trimmed) {
      const message = "The message could not be sent.";
      setError(message);
      throw new Error(message);
    }
    if (runningRef.current[id]) {
      const message = "This workflow is already running.";
      setError(message);
      throw new Error(message);
    }
    setChatRunning(id, true);
    setError(null);
    const previous = messagesRef.current[id] ?? [];
    const index = previous.findIndex((message) => message.id === messageId);
    const optimistic: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: "user",
      content: trimmed,
      createdAt: new Date().toISOString(),
    };
    setMessagesById((current) => ({
      ...current,
      [id]: [...(index < 0 ? previous : previous.slice(0, index)), optimistic],
    }));
    const controller = new AbortController();
    submitAbort.current = controller;
    try {
      const problem = await saveSteps();
      if (controller.signal.aborted) {
        setMessagesById((current) => ({ ...current, [id]: previous }));
        return;
      }
      if (problem) throw new Error(problem);
      const body = await api<{ workflow: WorkflowRecord; messages: ChatMessage[]; stepsChanged: boolean }>(
        `/api/workflows/${id}/messages`,
        {
          method: "POST",
          body: JSON.stringify({
            content: trimmed,
            messageId,
            test: chatTestNote(job, previews, testInput),
          }),
          signal: controller.signal,
        },
      );
      applyTurn(id, body);
    } catch (err) {
      if (wasAborted(err)) {
        try {
          const body = await api<{ messages: ChatMessage[] }>(`/api/workflows/${id}/messages`);
          setMessagesById((current) => ({ ...current, [id]: body.messages }));
        } catch {
          setMessagesById((current) => ({ ...current, [id]: previous }));
        }
        return;
      }
      try {
        const body = await api<{ messages: ChatMessage[] }>(`/api/workflows/${id}/messages`);
        setMessagesById((current) => ({ ...current, [id]: body.messages }));
      } catch {
        setMessagesById((current) => ({ ...current, [id]: previous }));
      }
      if (selectedIdRef.current === id) setError(messageOf(err));
      throw err;
    } finally {
      setChatRunning(id, false);
    }
  }

  async function onSend(content: string) {
    const id = selectedIdRef.current;
    if (!id || runningRef.current[id]) return;
    setChatRunning(id, true);
    setError(null);
    const optimistic: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: "user",
      content,
      createdAt: new Date().toISOString(),
    };
    setMessagesById((current) => ({
      ...current,
      [id]: [...(current[id] ?? []), optimistic],
    }));
    const controller = new AbortController();
    submitAbort.current = controller;
    try {
      const problem = await saveSteps();
      if (controller.signal.aborted) {
        setMessagesById((current) => ({
          ...current,
          [id]: (current[id] ?? []).filter((message) => message.id !== optimistic.id),
        }));
        return;
      }
      if (problem) throw new Error(problem);
      const body = await api<{ workflow: WorkflowRecord; messages: ChatMessage[]; stepsChanged: boolean }>(
        `/api/workflows/${id}/messages`,
        {
          method: "POST",
          body: JSON.stringify({ content, test: chatTestNote(job, previews, testInput) }),
          signal: controller.signal,
        },
      );
      applyTurn(id, body);
    } catch (err) {
      if (wasAborted(err)) {
        try {
          const body = await api<{ messages: ChatMessage[] }>(`/api/workflows/${id}/messages`);
          setMessagesById((current) => ({ ...current, [id]: body.messages }));
        } catch {
          setMessagesById((current) => ({
            ...current,
            [id]: (current[id] ?? []).filter((message) => message.id !== optimistic.id),
          }));
        }
        return;
      }
      setMessagesById((current) => ({
        ...current,
        [id]: (current[id] ?? []).filter((message) => message.id !== optimistic.id),
      }));
      if (selectedIdRef.current === id) setError(messageOf(err));
      throw err;
    } finally {
      setChatRunning(id, false);
    }
  }

  const folders = sidebarFolderNames(workflows);

  return (
    <>
    <ImportModal opened={importOpen} onClose={() => setImportOpen(false)} />
    <IntxShell
      section="workflows"
      user={user}
      admin={admin}
      sections={sections}
      workflows={workflows.map((workflow) => ({
        id: workflow.id,
        name: workflow.name,
        createdAt: workflow.createdAt,
        folder: workflow.folder,
        starred: workflow.starred,
        archived: workflow.archived,
        enabled: workflow.enabled,
        triggers: workflow.triggers ?? EMPTY_AGENT_TRIGGERS,
      }))}
      loadingWorkflows={!loaded}
      selectedWorkflowId={selectedId}
      onSelectWorkflow={select}
      onNewWorkflow={() => void create()}
      onImport={() => setImportOpen(true)}
      editing={editing}
    >
      <Box className={`intx-page ${selected ? "intx-page--interface" : "intx-page--empty"}`}>
      {!selected ? (
        <>
          {error ? (
            <Alert color="red" title="Something went wrong" m="sm">
              {error}
            </Alert>
          ) : null}
          <EmptyBody
            picture="agent"
            sentence={
              loaded
                ? "A workflow runs tools, agent database calls, workflows, sleep steps, and for-each blocks in order, as a job you can check."
                : "Loading workflows."
            }
          />
        </>
      ) : (
        <InterfaceWorkspace
          asideOpen={asideOpen}
          aside={
            <Tabs
              key={`${selected.id}:${editing ? "edit" : "open"}`}
              defaultValue={editing ? "build" : "triggers"}
              keepMounted
              keepMountedMode="display-none"
              className="intx-interface-tabs"
            >
              <div className="intx-interface-aside-bar">
                <Tabs.List>
                  {editing ? <Tabs.Tab value="build">Build</Tabs.Tab> : null}
                  <Tabs.Tab value="triggers">Triggers</Tabs.Tab>
                  <Tabs.Tab value="settings">Settings</Tabs.Tab>
                </Tabs.List>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="sm"
                  aria-label={asideOpen ? "Close sidebar" : "Open sidebar"}
                  onClick={() => setAsideOpen((open) => !open)}
                >
                  {asideOpen ? <IconChevronRight size={16} stroke={1.5} /> : <IconChevronLeft size={16} stroke={1.5} />}
                </ActionIcon>
              </div>
              {editing ? (
                <Tabs.Panel value="build" className="intx-interface-tab">
                  <ChatPanel
                    key={selected.id}
                    messages={messagesById[selected.id] ?? []}
                    loading={loadingChat}
                    busy={runningById[selected.id] === true}
                    onSend={onSend}
                    onEdit={onEdit}
                    onStop={async () => {
                      submitAbort.current?.abort();
                    }}
                    onError={setError}
                    placeholder="Describe the workflow, or ask for a change…"
                    emptyLabel="Describe the workflow. Later messages revise it. A test result is included when one is available."
                  />
                </Tabs.Panel>
              ) : null}
              <Tabs.Panel value="triggers" className="intx-interface-tab">
                <WorkflowTriggers
                  workflowId={selected.id}
                  editing={editing}
                  reloadKey={triggersRevision}
                  onTriggersChange={(triggers) => {
                    setWorkflows((current) =>
                      current.map((workflow) => (workflow.id === selected.id ? { ...workflow, triggers } : workflow)),
                    );
                  }}
                />
              </Tabs.Panel>
              <Tabs.Panel value="settings" className="intx-interface-tab">
                <WorkflowSettings
                  workflow={selected}
                  folders={folders}
                  editing={editing}
                  onSave={(patch) => saveSettings(patch)}
                  onTriggersCleared={() => {
                    setTriggersRevision((value) => value + 1);
                    setWorkflows((current) =>
                      current.map((workflow) =>
                        workflow.id === selected.id ? { ...workflow, triggers: EMPTY_AGENT_TRIGGERS } : workflow,
                      ),
                    );
                  }}
                  onDelete={() => void remove()}
                  onError={setError}
                />
              </Tabs.Panel>
            </Tabs>
          }
        >
          <Box className="intx-interface-stage">
            {error ? (
              <Alert color="red" m="sm">
                {error}
              </Alert>
            ) : null}
            <ScrollArea type="auto" offsetScrollbars p="md">
              <Stack gap="sm">
                <div>
                  <Text fw={600}>{selected.name}</Text>
                  <Text size="sm" c="dimmed">
                    {selected.description ||
                      "Steps run in order. A failed step stops the job and keeps the earlier results."}
                  </Text>
                </div>
                <CodeField
                  label="Input"
                  description="Saved on this workflow."
                  path={`workflow://${selected.id}/test-input.json`}
                  language="json"
                  minRows={3}
                  maxRows={12}
                  value={testInput}
                  onChange={setTestInput}
                />
                <Group>
                  <Button loading={running} onClick={() => void runTest()}>
                    Run
                  </Button>
                  {job ? (
                    <Badge color={job.status === "error" ? "red" : job.status === "done" ? "green" : "blue"}>
                      {job.status}
                    </Badge>
                  ) : null}
                  {job?.status === "running" ? (
                    <Button variant="default" loading={stoppingJob} onClick={() => void stopJob()}>
                      Mark stopped
                    </Button>
                  ) : null}
                  {editing ? (
                    <Button variant="default" loading={saving} onClick={() => void saveSteps()}>
                      Save steps
                    </Button>
                  ) : null}
                </Group>
                {job?.error ? (
                  <Text size="sm" c="red">
                    {job.error}
                  </Text>
                ) : null}
                <Text size="sm" c="dimmed">
                  Each step is a tool, a database call, a file call, a workflow, a sleep, or a for each. Arguments can use {"{{input.field}}"} and{" "}
                  {"{{steps.stepId.field}}"}. Inside for each, use {"{{item}}"}, {"{{item.field}}"}, and {"{{index}}"}.
                </Text>
                {steps.length === 0 ? <Text size="sm">No steps yet.</Text> : null}
                {steps.map((step, index) => (
                  <StepEditor
                    key={step.id}
                    step={step}
                    index={index}
                    editing={editing}
                    tools={tools}
                    databaseCalls={databaseCalls}
                    fileCalls={fileCalls}
                    workflows={workflows}
                    excludeWorkflowId={selected.id}
                    startOpen={freshId === step.id}
                    testing={testingId === step.id}
                    run={runFor(step.id)}
                    runFor={runFor}
                    testingId={testingId}
                    onTest={(next, loop) => void testStep(next, loop)}
                    onChange={(next) => setSteps((current) => current.map((item) => (item.id === step.id ? next : item)))}
                    onRemove={() => setSteps((current) => current.filter((item) => item.id !== step.id))}
                    stepCount={steps.length}
                    onMoveUp={
                      editing
                        ? () => setSteps((current) => moveStepDrafts(current, index, -1))
                        : undefined
                    }
                    onMoveDown={
                      editing
                        ? () => setSteps((current) => moveStepDrafts(current, index, 1))
                        : undefined
                    }
                  />
                ))}
                {editing ? (
                  <Group>
                    <Button
                      variant="default"
                      leftSection={<IconPlus size={16} />}
                      onClick={() => {
                        const draft = emptyCallDraft(`Step ${steps.length + 1}`, tools, databaseCalls);
                        setFreshId(draft.id);
                        setSteps((current) => [...current, draft]);
                      }}
                    >
                      Add step
                    </Button>
                    <Button
                      variant="default"
                      leftSection={<IconPlus size={16} />}
                      onClick={() => {
                        const draft: StepDraft = {
                          id: newStepId(),
                          name: `For each ${steps.length + 1}`,
                          kind: "foreach",
                          toolKey: "",
                          agentId: "",
                          callName: "",
                          callKind: "",
                          workflowId: "",
                          sleepMs: "",
                          args: "{}",
                          retries: 0,
                          foreachItems: "{{steps.list}}",
                          foreachSteps: [emptyCallDraft("Step 1", tools, databaseCalls)],
                        };
                        setFreshId(draft.id);
                        setSteps((current) => [...current, draft]);
                      }}
                    >
                      Add for each
                    </Button>
                    <Button
                      variant="default"
                      leftSection={<IconPlus size={16} />}
                      onClick={() => {
                        const draft = emptySleepDraft(`Sleep ${steps.length + 1}`);
                        setFreshId(draft.id);
                        setSteps((current) => [...current, draft]);
                      }}
                    >
                      Add sleep
                    </Button>
                  </Group>
                ) : null}
                {job?.status === "done" ? (
                  <CodeField
                    label="Output"
                    path={`workflow://${selected.id}/output.json`}
                    language="json"
                    value={jsonBlock(job.output)}
                    readOnly
                    resizable={false}
                    folding
                    lineNumbers="off"
                    minRows={8}
                    maxRows={8}
                  />
                ) : null}
              </Stack>
            </ScrollArea>
          </Box>
        </InterfaceWorkspace>
      )}
      </Box>
    </IntxShell>
    </>
  );
}

function StepEditor({
  step,
  index,
  editing,
  tools,
  databaseCalls,
  fileCalls,
  workflows,
  excludeWorkflowId,
  startOpen = false,
  testing = false,
  run = null,
  runFor,
  testingId,
  onTest,
  onChange,
  onRemove,
  nested = false,
  stepCount,
  onMoveUp,
  onMoveDown,
}: {
  step: StepDraft;
  index: number;
  editing: boolean;
  tools: ToolChoice[];
  databaseCalls: DatabaseChoice[];
  fileCalls: DatabaseChoice[];
  workflows: WorkflowRecord[];
  excludeWorkflowId: string | null;
  startOpen?: boolean;
  testing?: boolean;
  run?: StepRun | null;
  runFor: (id: string) => StepRun | null;
  testingId: string | null;
  onTest: (step: StepDraft, loop?: { item: string; index: number }) => void;
  onChange: (next: StepDraft) => void;
  onRemove: () => void;
  nested?: boolean;
  stepCount?: number;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const [itemText, setItemText] = useState("{\n}\n");
  const [itemIndex, setItemIndex] = useState(0);
  useEffect(() => {
    if (testing || run?.status === "error") setOpen(true);
  }, [testing, run?.status]);
  const title =
    step.name.trim() || (step.kind === "foreach" ? "For each" : step.kind === "sleep" ? "Sleep" : "Step");
  const statusColor = run?.status === "error" ? "red" : run?.status === "done" ? "green" : run?.status === "running" ? "blue" : "gray";
  const total = stepCount ?? index + 1;
  return (
    <Paper withBorder radius="md" p="xs" ml={nested ? "sm" : 0}>
      <Group justify="space-between" wrap="nowrap" gap="xs" align="center">
        <UnstyledButton
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
          style={{ flex: 1, minWidth: 0 }}
        >
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            <IconChevronRight
              size={14}
              stroke={1.5}
              aria-hidden
              style={{ flexShrink: 0, transform: open ? "rotate(90deg)" : undefined }}
            />
            <Text size="sm" fw={600} truncate>
              {index + 1}. {title}
            </Text>
            <Text size="xs" c="dimmed" truncate>
              {stepLabel(step, tools, databaseCalls, fileCalls, workflows)}
            </Text>
          </Group>
        </UnstyledButton>
        <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
          {onMoveUp || onMoveDown ? (
            <>
              <ActionIcon
                variant="subtle"
                color="gray"
                size="sm"
                aria-label="Move step up"
                disabled={index === 0}
                onClick={onMoveUp}
              >
                <IconChevronUp size={14} stroke={1.5} />
              </ActionIcon>
              <ActionIcon
                variant="subtle"
                color="gray"
                size="sm"
                aria-label="Move step down"
                disabled={index >= total - 1}
                onClick={onMoveDown}
              >
                <IconChevronDown size={14} stroke={1.5} />
              </ActionIcon>
            </>
          ) : null}
          {run ? (
            <Badge size="sm" color={statusColor} variant="light">
              {run.status}
            </Badge>
          ) : null}
        </Group>
      </Group>
      <Collapse expanded={open} keepMounted={false}>
        <Stack gap="xs" pt="xs">
          <TextInput
            label="Name"
            value={step.name}
            disabled={!editing}
            onChange={(event) => onChange({ ...step, name: event.currentTarget.value })}
          />
          {step.kind === "foreach" ? (
            <>
              <TextInput
                label="Items"
                description="Expression that resolves to an array, for example {{steps.list}}"
                value={step.foreachItems}
                disabled={!editing}
                onChange={(event) => onChange({ ...step, foreachItems: event.currentTarget.value })}
                styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
              />
              <Text size="xs" c="dimmed">
                Steps inside run once per item. Test runs every item from the expression. Step id {step.id}
              </Text>
              {step.foreachSteps.map((child, childIndex) => (
                <StepEditor
                  key={child.id}
                  step={child}
                  index={childIndex}
                  editing={editing}
                  tools={tools}
                  databaseCalls={databaseCalls}
                  fileCalls={fileCalls}
                  workflows={workflows}
                  excludeWorkflowId={excludeWorkflowId}
                  testing={testingId === child.id}
                  run={runFor(child.id)}
                  runFor={runFor}
                  testingId={testingId}
                  onTest={onTest}
                  nested
                  onChange={(next) =>
                    onChange({
                      ...step,
                      foreachSteps: step.foreachSteps.map((item) => (item.id === child.id ? next : item)),
                    })
                  }
                  onRemove={() =>
                    onChange({
                      ...step,
                      foreachSteps: step.foreachSteps.filter((item) => item.id !== child.id),
                    })
                  }
                  stepCount={step.foreachSteps.length}
                  onMoveUp={
                    editing
                      ? () =>
                          onChange({
                            ...step,
                            foreachSteps: moveStepDrafts(step.foreachSteps, childIndex, -1),
                          })
                      : undefined
                  }
                  onMoveDown={
                    editing
                      ? () =>
                          onChange({
                            ...step,
                            foreachSteps: moveStepDrafts(step.foreachSteps, childIndex, 1),
                          })
                      : undefined
                  }
                />
              ))}
              {editing ? (
                <Group justify="flex-end">
                  <Button
                    variant="default"
                    size="xs"
                    leftSection={<IconPlus size={14} />}
                    onClick={() =>
                      onChange({
                        ...step,
                        foreachSteps: [
                          ...step.foreachSteps,
                          emptyCallDraft(`Step ${step.foreachSteps.length + 1}`, tools, databaseCalls),
                        ],
                      })
                    }
                  >
                    Add step inside
                  </Button>
                  <Button
                    variant="default"
                    size="xs"
                    leftSection={<IconPlus size={14} />}
                    onClick={() =>
                      onChange({
                        ...step,
                        foreachSteps: [
                          ...step.foreachSteps,
                          emptySleepDraft(`Sleep ${step.foreachSteps.length + 1}`),
                        ],
                      })
                    }
                  >
                    Add sleep inside
                  </Button>
                </Group>
              ) : null}
              <Group justify="space-between">
                {editing ? (
                  <Button variant="subtle" color="red" leftSection={<IconTrash size={16} />} onClick={onRemove}>
                    Delete
                  </Button>
                ) : (
                  <span />
                )}
                <Button variant="default" loading={testing} onClick={() => onTest(step)}>
                  Test step
                </Button>
              </Group>
              <StepResult run={run} path={`workflow-step://${step.id}/output.json`} />
            </>
          ) : step.kind === "sleep" ? (
            <>
              <TextInput
                label="Milliseconds"
                description={
                  nested
                    ? "Whole number or template, for example 2000 or {{input.delayMs}}. Test is capped at 30 seconds."
                    : "Whole number or template, for example 2000 or {{input.delayMs}}. Test is capped at 30 seconds. Step id " +
                      step.id
                }
                value={step.sleepMs}
                disabled={!editing}
                onChange={(event) => onChange({ ...step, sleepMs: event.currentTarget.value })}
                styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
              />
              <Group justify="space-between">
                {editing ? (
                  <Button variant="subtle" color="red" leftSection={<IconTrash size={16} />} onClick={onRemove}>
                    Delete
                  </Button>
                ) : (
                  <span />
                )}
                <Button variant="default" loading={testing} onClick={() => onTest(step, nested ? { item: itemText, index: itemIndex } : undefined)}>
                  Test step
                </Button>
              </Group>
              <StepResult run={run} path={`workflow-step://${step.id}/output.json`} />
            </>
          ) : (
            <>
              <Select
                label="Tool, database call, file call, or workflow"
                data={[
                  {
                    group: "Tools",
                    items: tools.map((tool) => ({ value: tool.key, label: tool.name })),
                  },
                  {
                    group: "Database calls",
                    items: databaseCalls.map((call) => ({
                      value: `agentdb:${call.agentId}:${call.callName}`,
                      label: call.label,
                    })),
                  },
                  {
                    group: "File calls",
                    items: fileCalls.map((call) => ({
                      value: `agentfile:${call.agentId}:${call.callName}`,
                      label: call.label,
                    })),
                  },
                  {
                    group: "Workflows",
                    items: workflowSelectData(workflows, excludeWorkflowId, step.workflowId),
                  },
                ].filter((group) => group.items.length > 0)}
                value={stepTarget(step) || null}
                disabled={!editing}
                searchable
                onChange={(value) => onChange({ ...step, ...applyStepTarget(value) })}
              />
              <CodeField
                label="Arguments"
                description={
                  nested
                    ? `Step id ${step.id}. Use {{item}}, {{item.field}}, {{index}}, {{input}}, and {{steps}}.`
                    : `Step id ${step.id}. Use {{input}} and {{steps}}.`
                }
                path={`workflow-step://${step.id}/args.json`}
                language="json"
                minRows={3}
                maxRows={12}
                value={step.args}
                disabled={!editing}
                onChange={(args) => onChange({ ...step, args })}
              />
              <NumberInput
                label="Retries"
                min={0}
                max={5}
                value={step.retries}
                disabled={!editing}
                onChange={(value) => onChange({ ...step, retries: typeof value === "number" ? value : 0 })}
              />
              {nested ? (
                <Group align="flex-end" wrap="nowrap">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <CodeField
                      label="Item"
                      description="JSON for {{item}} when testing this step."
                      path={`workflow-step://${step.id}/item.json`}
                      language="json"
                      minRows={2}
                      maxRows={8}
                      value={itemText}
                      onChange={setItemText}
                    />
                  </div>
                  <NumberInput
                    label="Index"
                    min={0}
                    value={itemIndex}
                    onChange={(value) => setItemIndex(typeof value === "number" ? value : 0)}
                    w={100}
                  />
                </Group>
              ) : null}
              <Group justify="space-between">
                {editing ? (
                  <Button variant="subtle" color="red" leftSection={<IconTrash size={16} />} onClick={onRemove}>
                    Delete
                  </Button>
                ) : (
                  <span />
                )}
                <Button
                  variant="default"
                  loading={testing}
                  onClick={() => onTest(step, nested ? { item: itemText, index: itemIndex } : undefined)}
                >
                  Test step
                </Button>
              </Group>
              <StepResult run={run} path={`workflow-step://${step.id}/output.json`} />
            </>
          )}
        </Stack>
      </Collapse>
    </Paper>
  );
}

function StepResult({ run, path }: { run: StepRun | null; path: string }) {
  if (!run) return null;
  const showOutput = run.status === "done" || run.output != null;
  return (
    <Stack gap={4}>
      {run.error ? (
        <Text size="sm" c="red">
          {run.error}
        </Text>
      ) : null}
      {showOutput ? (
        <CodeField
          label="Output"
          path={path}
          language="json"
          value={jsonBlock(run.output)}
          readOnly
          resizable={false}
          folding
          lineNumbers="off"
          minRows={8}
          maxRows={8}
        />
      ) : null}
    </Stack>
  );
}

function WorkflowSettings({
  workflow,
  folders,
  editing,
  onSave,
  onTriggersCleared,
  onDelete,
  onError,
}: {
  workflow: WorkflowRecord;
  folders: string[];
  editing: boolean;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
  onTriggersCleared: () => void;
  onDelete: () => void;
  onError: (message: string) => void;
}) {
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archivePrompt, setArchivePrompt] = useState("");
  const [name, setName] = useState(workflow.name);
  const [description, setDescription] = useState(workflow.description);
  const [inputSchema, setInputSchema] = useState(workflow.inputSchema);
  const [outputMap, setOutputMap] = useState(workflow.outputMap);
  const [enabled, setEnabled] = useState(workflow.enabled);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setName(workflow.name);
    setDescription(workflow.description);
    setInputSchema(workflow.inputSchema);
    setOutputMap(workflow.outputMap);
    setEnabled(workflow.enabled);
  }, [workflow.id, workflow.updatedAt]);

  async function exportBundle() {
    setExporting(true);
    try {
      await downloadExport(`/api/workflows/${workflow.id}/export`, exportFileName(workflow.name));
    } catch (err) {
      onError(messageOf(err));
    } finally {
      setExporting(false);
    }
  }

  async function save() {
    setSaving(true);
    try {
      await onSave({ name, description, inputSchema, outputMap, enabled });
    } catch (err) {
      onError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  async function loadTriggerFlags(workflowId: string): Promise<AgentTriggerFlags> {
    const body = await api<{
      triggers?: {
        scheduleEnabled: boolean;
        apiEnabled: boolean;
        webhookEnabled: boolean;
        mcpEnabled: boolean;
      };
    }>(`/api/workflows/${workflowId}/triggers`);
    const triggers = body.triggers ?? {
      scheduleEnabled: false,
      apiEnabled: false,
      webhookEnabled: false,
      mcpEnabled: false,
    };
    return {
      scheduleEnabled: triggers.scheduleEnabled,
      apiEnabled: triggers.apiEnabled,
      webhookEnabled: triggers.webhookEnabled,
      mcpEnabled: triggers.mcpEnabled,
    };
  }

  async function confirmArchive() {
    if (archiving) return;
    setArchiving(true);
    try {
      await onSave({ archived: true });
      onTriggersCleared();
      setArchiveOpen(false);
    } catch (err) {
      onError(messageOf(err));
    } finally {
      setArchiving(false);
    }
  }

  async function requestArchive(next: boolean) {
    if (!editing) return;
    if (!next) {
      try {
        await onSave({ archived: false });
      } catch (err) {
        onError(messageOf(err));
      }
      return;
    }
    try {
      const flags = await loadTriggerFlags(workflow.id);
      if (hasActiveTriggers(flags)) {
        setArchivePrompt(archiveTriggersPrompt(activeTriggerLabels(flags)));
        setArchiveOpen(true);
        return;
      }
      await onSave({ archived: true });
      onTriggersCleared();
    } catch (err) {
      onError(messageOf(err));
    }
  }

  const placement: SidebarPlacementValue = { folder: workflow.folder, starred: workflow.starred };

  return (
    <>
    <ArchiveTriggersModal
      opened={archiveOpen}
      entityLabel={workflow.name}
      message={archivePrompt}
      loading={archiving}
      onClose={() => setArchiveOpen(false)}
      onConfirm={() => void confirmArchive()}
    />
    <ScrollArea type="auto" offsetScrollbars p="sm">
      <Stack gap="sm">
        <TextInput label="Name" value={name} disabled={!editing} onChange={(event) => setName(event.currentTarget.value)} />
        <Textarea label="Description" autosize minRows={2} value={description} disabled={!editing} onChange={(event) => setDescription(event.currentTarget.value)} />
        <Checkbox label="Enabled" checked={enabled} disabled={!editing} onChange={(event) => setEnabled(event.currentTarget.checked)} />
        <Checkbox
          label="Archived"
          description="Hides this workflow in the sidebar until you choose Show archived."
          checked={workflow.archived}
          disabled={!editing || archiving}
          onChange={(event) => void requestArchive(event.currentTarget.checked)}
        />
        <CodeField
          label="Input schema"
          description="JSON Schema object. Required fields are checked when a job starts."
          path={`workflow://${workflow.id}/input-schema.json`}
          language="json"
          minRows={3}
          maxRows={12}
          value={inputSchema}
          disabled={!editing}
          onChange={setInputSchema}
        />
        <CodeField
          label="Output"
          description="Optional JSON. Leave empty to return the last step. References use the same {{input}} and {{steps}} form."
          path={`workflow://${workflow.id}/output-map.json`}
          language="json"
          minRows={2}
          maxRows={10}
          value={outputMap}
          disabled={!editing}
          onChange={setOutputMap}
        />
          {editing ? (
          <SidebarPlacementFields
            value={placement}
            folders={folders}
            onChange={async (next) => {
              await onSave(next);
            }}
          />
        ) : null}
        {editing ? (
          <Group justify="space-between">
            <Button color="red" variant="subtle" onClick={onDelete}>
              Delete
            </Button>
            <Group>
              <Button variant="default" loading={exporting} onClick={() => void exportBundle()}>
                Export
              </Button>
              <Button loading={saving} onClick={() => void save()}>
                Save
              </Button>
            </Group>
          </Group>
        ) : null}
      </Stack>
    </ScrollArea>
    </>
  );
}
