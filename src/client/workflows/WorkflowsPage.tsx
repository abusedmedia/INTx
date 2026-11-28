import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  NumberInput,
  ScrollArea,
  Select,
  Stack,
  Switch,
  Tabs,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { IconChevronLeft, IconChevronRight, IconPlus, IconTrash } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";
import { readAppLocation, updateAppSearch } from "../extension-context";
import type { AppSection } from "../sections";
import { EmptyBody } from "../shell/EmptyBody";
import { InterfaceWorkspace } from "../shell/InterfaceWorkspace";
import { IntxShell } from "../shell/IntxShell";
import { sidebarFolderNames } from "../shell/sidebar-list";
import { SidebarPlacementFields, type SidebarPlacementValue } from "../shell/SidebarPlacement";
import { WorkflowTriggers } from "./WorkflowTriggers";

type User = { email: string; name: string };

type StepDraft = {
  id: string;
  name: string;
  toolKey: string;
  args: string;
  retries: number;
};

type WorkflowRecord = {
  id: string;
  name: string;
  description: string;
  inputSchema: string;
  steps: { id: string; name: string; toolKey: string; args: unknown; retries: number }[];
  outputMap: string;
  enabled: boolean;
  folder: string;
  starred: boolean;
  createdAt: string;
  updatedAt: string;
};

type JobStep = {
  id: string;
  name: string;
  toolKey: string;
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

function newStepId(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return `s_${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function draftsFrom(workflow: WorkflowRecord): StepDraft[] {
  return workflow.steps.map((step) => ({
    id: step.id,
    name: step.name,
    toolKey: step.toolKey,
    args: JSON.stringify(step.args ?? {}, null, 2),
    retries: step.retries,
  }));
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asideOpen, setAsideOpen] = useState(true);
  const [steps, setSteps] = useState<StepDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [testInput, setTestInput] = useState("{\n}\n");
  const [job, setJob] = useState<JobRecord | null>(null);
  const [running, setRunning] = useState(false);

  const selected = workflows.find((workflow) => workflow.id === selectedId) ?? null;

  useEffect(() => {
    let cancel = false;
    Promise.all([api<{ workflows: WorkflowRecord[] }>("/api/workflows"), api<{ tools: ToolChoice[] }>("/api/workflows/tools")])
      .then(([body, toolBody]) => {
        if (cancel) return;
        setWorkflows(body.workflows);
        setTools(toolBody.tools);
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
    setJob(null);
    updateAppSearch("/workflows", (url) => {
      url.searchParams.set("w", selected.id);
    });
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

  async function saveSteps() {
    if (!selected || !editing) return;
    setSaving(true);
    setError(null);
    try {
      const parsed = steps.map((step) => ({
        id: step.id,
        name: step.name.trim() || "Step",
        toolKey: step.toolKey,
        args: JSON.parse(step.args || "{}") as unknown,
        retries: step.retries,
      }));
      const body = await api<{ workflow: WorkflowRecord }>(`/api/workflows/${selected.id}`, {
        method: "PATCH",
        body: JSON.stringify({ steps: parsed }),
      });
      setWorkflows((current) => current.map((workflow) => (workflow.id === body.workflow.id ? body.workflow : workflow)));
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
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
    const next = workflows.filter((workflow) => workflow.id !== selected.id);
    setWorkflows(next);
    setSelectedId(next[0]?.id ?? null);
  }

  async function runTest() {
    if (!selected) return;
    setRunning(true);
    setError(null);
    try {
      const input = JSON.parse(testInput || "{}") as unknown;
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

  const folders = sidebarFolderNames(workflows);

  return (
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
        enabled: workflow.enabled,
      }))}
      loadingWorkflows={!loaded}
      selectedWorkflowId={selectedId}
      onSelectWorkflow={select}
      onNewWorkflow={() => void create()}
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
            sentence={loaded ? "A workflow runs enabled tools in order, as a job you can check." : "Loading workflows."}
          />
        </>
      ) : (
        <InterfaceWorkspace
          asideOpen={asideOpen}
          aside={
            <Tabs defaultValue="steps" className="intx-interface-tabs">
              <div className="intx-interface-aside-bar">
                <Tabs.List>
                  <Tabs.Tab value="steps">Steps</Tabs.Tab>
                  <Tabs.Tab value="test">Test</Tabs.Tab>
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
              <Tabs.Panel value="steps" className="intx-interface-tab">
                <ScrollArea type="auto" offsetScrollbars p="sm">
                  <Stack gap="sm">
                    <Text size="sm" c="dimmed">
                      Each step calls one enabled tool. Arguments can use {"{{input.field}}"} and {"{{steps.stepId.field}}"}.
                    </Text>
                    {steps.map((step, index) => (
                      <Stack key={step.id} gap="xs">
                        <Group justify="space-between">
                          <Text size="sm" fw={600}>
                            {index + 1}. {step.name || "Step"}
                          </Text>
                          {editing ? (
                            <ActionIcon
                              variant="subtle"
                              color="red"
                              aria-label="Remove step"
                              onClick={() => setSteps((current) => current.filter((item) => item.id !== step.id))}
                            >
                              <IconTrash size={16} stroke={1.5} />
                            </ActionIcon>
                          ) : null}
                        </Group>
                        <TextInput
                          label="Name"
                          value={step.name}
                          disabled={!editing}
                          onChange={(event) =>
                            setSteps((current) =>
                              current.map((item) => (item.id === step.id ? { ...item, name: event.currentTarget.value } : item)),
                            )
                          }
                        />
                        <Select
                          label="Tool"
                          data={tools.map((tool) => ({ value: tool.key, label: tool.name }))}
                          value={step.toolKey || null}
                          disabled={!editing}
                          searchable
                          onChange={(value) =>
                            setSteps((current) =>
                              current.map((item) => (item.id === step.id ? { ...item, toolKey: value ?? "" } : item)),
                            )
                          }
                        />
                        <Textarea
                          label="Arguments"
                          description={`Step id ${step.id}`}
                          autosize
                          minRows={3}
                          value={step.args}
                          disabled={!editing}
                          onChange={(event) =>
                            setSteps((current) =>
                              current.map((item) => (item.id === step.id ? { ...item, args: event.currentTarget.value } : item)),
                            )
                          }
                          styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                        />
                        <NumberInput
                          label="Retries"
                          min={0}
                          max={5}
                          value={step.retries}
                          disabled={!editing}
                          onChange={(value) =>
                            setSteps((current) =>
                              current.map((item) =>
                                item.id === step.id ? { ...item, retries: typeof value === "number" ? value : 0 } : item,
                              ),
                            )
                          }
                        />
                      </Stack>
                    ))}
                    {editing ? (
                      <Group>
                        <Button
                          variant="default"
                          leftSection={<IconPlus size={16} />}
                          onClick={() =>
                            setSteps((current) => [
                              ...current,
                              { id: newStepId(), name: `Step ${current.length + 1}`, toolKey: tools[0]?.key ?? "", args: "{}", retries: 1 },
                            ])
                          }
                        >
                          Add step
                        </Button>
                        <Button loading={saving} onClick={() => void saveSteps()}>
                          Save steps
                        </Button>
                      </Group>
                    ) : null}
                  </Stack>
                </ScrollArea>
              </Tabs.Panel>
              <Tabs.Panel value="test" className="intx-interface-tab">
                <ScrollArea type="auto" offsetScrollbars p="sm">
                  <Stack gap="sm">
                    <Textarea
                      label="Input"
                      autosize
                      minRows={4}
                      value={testInput}
                      onChange={(event) => setTestInput(event.currentTarget.value)}
                      styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                    />
                    <Button loading={running} onClick={() => void runTest()}>
                      Run
                    </Button>
                    {job ? <JobView job={job} /> : null}
                  </Stack>
                </ScrollArea>
              </Tabs.Panel>
              <Tabs.Panel value="triggers" className="intx-interface-tab">
                <WorkflowTriggers workflowId={selected.id} editing={editing} />
              </Tabs.Panel>
              <Tabs.Panel value="settings" className="intx-interface-tab">
                <WorkflowSettings
                  workflow={selected}
                  folders={folders}
                  editing={editing}
                  onSave={(patch) => saveSettings(patch)}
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
              <Stack gap="xs">
                <Text fw={600}>{selected.name}</Text>
                <Text size="sm" c="dimmed">
                  {selected.description || "Steps run in order. A failed step stops the job and keeps the earlier results."}
                </Text>
                {selected.steps.length === 0 ? <Text size="sm">No steps yet.</Text> : null}
                {selected.steps.map((step, index) => (
                  <Text key={step.id} size="sm">
                    {index + 1}. {step.name} · {tools.find((tool) => tool.key === step.toolKey)?.name ?? step.toolKey}
                  </Text>
                ))}
                {job ? <JobView job={job} /> : null}
              </Stack>
            </ScrollArea>
          </Box>
        </InterfaceWorkspace>
      )}
      </Box>
    </IntxShell>
  );
}

function JobView({ job }: { job: JobRecord }) {
  return (
    <Stack gap="xs">
      <Group gap="xs">
        <Badge color={job.status === "error" ? "red" : job.status === "done" ? "green" : "blue"}>{job.status}</Badge>
        <Text size="xs" c="dimmed">
          {job.trigger} · {job.id}
        </Text>
      </Group>
      {job.error ? (
        <Text size="sm" c="red">
          {job.error}
        </Text>
      ) : null}
      {job.steps.map((step) => (
        <Stack key={step.id} gap={2}>
          <Text size="sm">
            {step.name} · {step.status}
            {step.error ? ` · ${step.error}` : ""}
          </Text>
          {step.status === "done" ? (
            <Text size="xs" c="dimmed" style={{ whiteSpace: "pre-wrap" }}>
              {JSON.stringify(step.output, null, 2)}
            </Text>
          ) : null}
        </Stack>
      ))}
      {job.status === "done" ? (
        <Text size="xs" style={{ whiteSpace: "pre-wrap" }}>
          {JSON.stringify(job.output, null, 2)}
        </Text>
      ) : null}
    </Stack>
  );
}

function WorkflowSettings({
  workflow,
  folders,
  editing,
  onSave,
  onDelete,
  onError,
}: {
  workflow: WorkflowRecord;
  folders: string[];
  editing: boolean;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
  onDelete: () => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState(workflow.name);
  const [description, setDescription] = useState(workflow.description);
  const [inputSchema, setInputSchema] = useState(workflow.inputSchema);
  const [outputMap, setOutputMap] = useState(workflow.outputMap);
  const [enabled, setEnabled] = useState(workflow.enabled);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(workflow.name);
    setDescription(workflow.description);
    setInputSchema(workflow.inputSchema);
    setOutputMap(workflow.outputMap);
    setEnabled(workflow.enabled);
  }, [workflow.id, workflow.updatedAt]);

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

  const placement: SidebarPlacementValue = { folder: workflow.folder, starred: workflow.starred };

  return (
    <ScrollArea type="auto" offsetScrollbars p="sm">
      <Stack gap="sm">
        <TextInput label="Name" value={name} disabled={!editing} onChange={(event) => setName(event.currentTarget.value)} />
        <Textarea label="Description" autosize minRows={2} value={description} disabled={!editing} onChange={(event) => setDescription(event.currentTarget.value)} />
        <Switch label="Enabled" checked={enabled} disabled={!editing} onChange={(event) => setEnabled(event.currentTarget.checked)} />
        <Textarea
          label="Input schema"
          description="JSON Schema object. Required fields are checked when a job starts."
          autosize
          minRows={3}
          value={inputSchema}
          disabled={!editing}
          onChange={(event) => setInputSchema(event.currentTarget.value)}
          styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
        />
        <Textarea
          label="Output"
          description="Optional JSON. Leave empty to return the last step. References use the same {{input}} and {{steps}} form."
          autosize
          minRows={2}
          value={outputMap}
          disabled={!editing}
          onChange={(event) => setOutputMap(event.currentTarget.value)}
          styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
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
            <Button loading={saving} onClick={() => void save()}>
              Save
            </Button>
          </Group>
        ) : null}
      </Stack>
    </ScrollArea>
  );
}
