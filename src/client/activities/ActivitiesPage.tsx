import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Center,
  Code,
  Collapse,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Checkbox,
  Tabs,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { IconChevronLeft, IconChevronRight, IconTool } from "@tabler/icons-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, messageOf } from "../api";
import { ActivityFeed } from "./ActivityFeed";
import type { ActivityKind } from "../shell/IntxShell";
import { AppReply } from "../chat/AppReply";
import { absoluteTime, formatDuration, relativeTime } from "../chat/relative-time";
import type { AppSection } from "../sections";
import { EmptyBody } from "../shell/EmptyBody";
import { InterfaceWorkspace } from "../shell/InterfaceWorkspace";
import { IntxShell } from "../shell/IntxShell";
import { isJsonObjectText, readWidgetReply } from "../../widgets/registry";
import { renderChatWidget } from "../../widgets/render";
import { readSelectModel } from "../../widgets/select/model";
import { SelectWidget } from "../../widgets/select/SelectWidget";
import { SELECT_WIDGET } from "../../widgets/select/widget";
import { readSelectionModel } from "../../widgets/selection/model";
import { SelectionWidget } from "../../widgets/selection/SelectionWidget";
import { SELECTION_WIDGET } from "../../widgets/selection/widget";
import { readTasksModel } from "../../widgets/tasks/model";
import { TasksWidget } from "../../widgets/tasks/TasksWidget";
import { TASKS_WIDGET } from "../../widgets/tasks/widget";
import { TextWidget } from "../../widgets/text/TextWidget";
import { CodeField } from "../tools/CodeField";

type User = { email: string; name: string };

type ActivityOwner = { id: string; email: string; name: string };
type ActivityLauncher = { id: string; label: string };
type ActivityAgent = {
  id: string;
  name: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  running: boolean;
  lastStatus: string;
  lastRunAt: string;
};
type ActivityToolCall = {
  name: string;
  input: string;
  output: string;
};
type ActivityTurnUsage = {
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number | null;
};
type ActivityTurn = {
  turn: number;
  thought: string;
  text: string;
  reply: string;
  tools: ActivityToolCall[];
  usage: ActivityTurnUsage | null;
};
type ActivityRun = {
  id: string;
  status: string;
  trigger: string;
  launcher: string;
  startedBy: string;
  input: string;
  output: string;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  tools: string[] | null;
  turns: number | null;
  turnTools: ActivityTurn[] | null;
  provider: string;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
};
type Catalog = { owners: ActivityOwner[]; launchers: ActivityLauncher[]; agents: ActivityAgent[] };
type Detail = { agent: { id: string; name: string; ownerEmail: string; ownerName: string }; runs: ActivityRun[] };
type AppActivityItem = {
  id: string;
  name: string;
  ownerEmail: string;
  opens: number;
  people: number;
  publicOpens: number;
  lastAt: string;
};
type AppCatalog = { owners: ActivityOwner[]; apps: AppActivityItem[] };
type AppAccess = { id: string; email: string; name: string; source: string; event?: string; createdAt: string };
type AppDetail = {
  app: { id: string; name: string; ownerEmail: string };
  totals: { opens: number; people: number; publicOpens: number };
  accesses: AppAccess[];
};
type ToolActivityItem = { key: string; name: string; calls: number; errors: number; lastAt: string };
type ToolCatalog = { tools: ToolActivityItem[] };
type ToolRun = {
  id: string;
  email: string;
  name: string;
  caller: string;
  trigger: string;
  status: string;
  error: string | null;
  input: string;
  output: string;
  createdAt: string;
  finishedAt: string | null;
  fromCache: boolean;
};
type ToolDetail = {
  tool: { key: string; name: string };
  totals: { calls: number; errors: number; byTrigger: { trigger: string; calls: number; errors: number }[] };
  runs: ToolRun[];
};

type WorkflowActivityItem = {
  id: string;
  name: string;
  ownerEmail: string;
  jobs: number;
  errors: number;
  running: boolean;
  lastAt: string;
};
type WorkflowCatalog = { owners: ActivityOwner[]; workflows: WorkflowActivityItem[] };
type WorkflowJobStep = {
  id: string;
  name: string;
  toolKey: string;
  agentId?: string;
  callName?: string;
  status: string;
  error: string | null;
  input: unknown;
  output: unknown;
};
type WorkflowJob = {
  id: string;
  trigger: string;
  status: string;
  error: string | null;
  input: unknown;
  steps: WorkflowJobStep[];
  output: unknown;
  createdAt: string;
  finishedAt: string | null;
};
type WorkflowDetail = {
  workflow: { id: string; name: string; ownerEmail: string; ownerName: string };
  jobs: WorkflowJob[];
};

function sourceLabel(source: string): string {
  if (source === "chat") return "Chat";
  if (source === "public") return "Public";
  return "Apps";
}

function accessLabel(source: string, event: string): string {
  const where = sourceLabel(source);
  return event ? `${event} · ${where}` : where;
}

function personLabel(name: string, email: string): string {
  return name || email || "Anonymous";
}

function toolRunnerLabel(row: ToolRun): string {
  if (row.name || row.email) return personLabel(row.name, row.email);
  if (row.caller) return row.caller;
  if (row.trigger === "api") return "API";
  if (row.trigger === "schedule") return "Schedule";
  return "Anonymous";
}

function activityQuery(ownerId: string, launcherId: string): string {
  const params = new URLSearchParams();
  if (ownerId !== "all") params.set("owner", ownerId);
  if (launcherId !== "all") params.set("launcher", launcherId);
  const text = params.toString();
  return text ? `?${text}` : "";
}

function PlatformActivity({
  loaded,
  error,
  selected,
  app,
}: {
  loaded: boolean;
  error: string | null;
  selected: boolean;
  app: AppDetail | null;
}) {
  return (
    <Box className={selected ? "intx-page intx-page--interface" : "intx-page intx-page--empty"}>
      {error ? (
        <Alert color="red" title="Something went wrong" m="sm">
          {error}
        </Alert>
      ) : null}
      {!selected || !app ? (
        <EmptyBody
          picture="agent"
          sentence={
            !loaded || selected
              ? "Loading activity."
              : "An app open shows up here when someone opens the page, including a public link."
          }
        />
      ) : (
        <Box className="intx-interface-stage intx-activity-stage">
          <ScrollArea type="auto" offsetScrollbars>
            <ActivityFeed
              title={app.app.name}
              subtitle={app.app.ownerEmail}
              totals={[
                { label: "Opens", value: String(app.totals.opens) },
                { label: "People", value: String(app.totals.people) },
                { label: "Public", value: String(app.totals.publicOpens) },
              ]}
              rows={app.accesses.map((row) => ({
                id: row.id,
                primary: personLabel(row.name, row.email),
                secondary: `${accessLabel(row.source, row.event ?? "")} · ${absoluteTime(row.createdAt)}`,
              }))}
              empty="No opens in this list."
            />
          </ScrollArea>
        </Box>
      )}
    </Box>
  );
}

function ToolActivity({
  loaded,
  error,
  tool,
  selectedRunId,
  onSelectRun,
  asideOpen,
  onAsideOpen,
  now,
}: {
  loaded: boolean;
  error: string | null;
  tool: ToolDetail | null;
  selectedRunId: string | null;
  onSelectRun: (id: string | null) => void;
  asideOpen: boolean;
  onAsideOpen: (open: boolean) => void;
  now: number;
}) {
  const selectedRun = tool?.runs.find((run) => run.id === selectedRunId) ?? null;
  return (
    <Box className={tool ? "intx-page intx-page--interface" : "intx-page intx-page--empty"}>
      {error ? (
        <Alert color="red" title="Something went wrong" m="sm">
          {error}
        </Alert>
      ) : null}
      {!tool ? (
        <EmptyBody
          picture="agent"
          sentence={
            !loaded
              ? "Loading activity."
              : "A tool call shows up here after Test, a schedule, an API call, an agent, an app, or MCP."
          }
        />
      ) : (
        <InterfaceWorkspace
          asideOpen={asideOpen}
          onToggleAside={() => onAsideOpen(!asideOpen)}
          aside={
            <Tabs value="details" className="intx-interface-tabs">
              <div className="intx-interface-aside-bar">
                <Tabs.List>
                  <Tabs.Tab value="details">Details</Tabs.Tab>
                </Tabs.List>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="sm"
                  aria-label={asideOpen ? "Close sidebar" : "Open sidebar"}
                  aria-expanded={asideOpen}
                  onClick={() => onAsideOpen(!asideOpen)}
                >
                  {asideOpen ? <IconChevronRight size={16} stroke={1.5} /> : <IconChevronLeft size={16} stroke={1.5} />}
                </ActionIcon>
              </div>
              <Tabs.Panel value="details" className="intx-interface-tab">
                <ScrollArea type="auto" offsetScrollbars p="sm">
                  {selectedRun ? (
                    <ToolRunDetails run={selectedRun} name={tool.tool.name} now={now} />
                  ) : (
                    <ToolSummary tool={tool} />
                  )}
                </ScrollArea>
              </Tabs.Panel>
            </Tabs>
          }
        >
          <Box className="intx-interface-stage intx-activity-stage">
            <div className="intx-activity-head">
              <Text fw={600}>{tool.tool.name}</Text>
              <Text size="xs" c="dimmed">
                {tool.totals.byTrigger.map((item) => `${item.trigger} ${item.calls}`).join(" · ") || "No calls yet"}
              </Text>
            </div>
            <ScrollArea flex={1} type="auto" offsetScrollbars>
              <Stack gap={2} className="intx-activity-runs">
                {tool.runs.map((run) => (
                  <UnstyledButton
                    key={run.id}
                    className={`intx-activity-run${run.id === selectedRunId ? " intx-activity-run--active" : ""}`}
                    aria-pressed={run.id === selectedRunId}
                    onClick={() => {
                      onSelectRun(run.id === selectedRunId ? null : run.id);
                      onAsideOpen(true);
                    }}
                  >
                    <Group justify="space-between" wrap="nowrap" gap="xs">
                      <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                        <Badge size="xs" variant="light" color={statusColor(run.status)}>
                          {statusLabel(run.status)}
                        </Badge>
                        <Badge size="xs" variant="outline" color="gray">
                          {run.trigger}
                        </Badge>
                        {run.fromCache ? (
                          <Badge size="xs" variant="outline" color="teal">
                            Cache
                          </Badge>
                        ) : null}
                        <Text size="sm" truncate>
                          {toolRunnerLabel(run)}
                        </Text>
                      </Group>
                      <Text size="xs" c="dimmed" style={{ flex: "none" }}>
                        {relativeTime(run.createdAt, now)}
                      </Text>
                    </Group>
                    <Text size="xs" c="dimmed" truncate mt={4}>
                      {preview(run.input)}
                    </Text>
                  </UnstyledButton>
                ))}
                {tool.runs.length === 0 ? (
                  <Text size="xs" c="dimmed" px="xs" py={6}>
                    No calls in this list.
                  </Text>
                ) : null}
                {tool.runs.length === 50 ? (
                  <Text size="xs" c="dimmed" px="xs" py={6}>
                    The latest 50 calls.
                  </Text>
                ) : null}
              </Stack>
            </ScrollArea>
          </Box>
        </InterfaceWorkspace>
      )}
    </Box>
  );
}

function ToolSummary({ tool }: { tool: ToolDetail }) {
  const latest = tool.runs[0] ?? null;
  return (
    <Stack gap="sm">
      <Stack gap={2}>
        <Text fw={600}>{tool.tool.name}</Text>
        <Text size="xs" c="dimmed">
          {tool.totals.byTrigger.map((item) => `${item.trigger} ${item.calls}`).join(" · ") || "No triggers yet"}
        </Text>
      </Stack>
      <Field label="Calls">{String(tool.totals.calls)}</Field>
      <Field label="Failed">{String(tool.totals.errors)}</Field>
      <Field label="Last call">{latest ? absoluteTime(latest.createdAt) : "None"}</Field>
      {latest ? <Field label="Last started by">{toolRunnerLabel(latest)}</Field> : null}
      <Field label="Listed">{tool.runs.length === 50 ? "The latest 50" : String(tool.runs.length)}</Field>
    </Stack>
  );
}

function ToolRunDetails({ run, name, now }: { run: ToolRun; name: string; now: number }) {
  return (
    <Stack gap="sm">
      <Stack gap={2}>
        <Text fw={600}>{name}</Text>
        <Text size="xs" c="dimmed">
          {toolRunnerLabel(run)}
        </Text>
      </Stack>
      <Group gap="xs">
        <Badge size="sm" variant="light" color={statusColor(run.status)}>
          {statusLabel(run.status)}
        </Badge>
        <Badge size="sm" variant="outline" color="gray">
          {run.trigger}
        </Badge>
        {run.fromCache ? (
          <Badge size="sm" variant="outline" color="teal">
            Cache
          </Badge>
        ) : null}
      </Group>
      {run.fromCache ? <Field label="Source">Response cache (the tool did not run)</Field> : null}
      <Field label="How it started">{toolRunnerLabel(run)}</Field>
      <Field label="Started">{absoluteTime(run.createdAt)}</Field>
      <Field label="Finished">{run.finishedAt ? absoluteTime(run.finishedAt) : "Not recorded"}</Field>
      <Field label="Duration">
        {run.finishedAt ? formatDuration(run.createdAt, run.finishedAt, now) || "Not recorded" : "Not recorded"}
      </Field>
      <Field label="Input">
        <Code block className="intx-activity-block">
          {run.input || "Not recorded"}
        </Code>
      </Field>
      {run.status === "error" ? (
        <Field label="Error">
          <Text size="sm" c="red">
            {run.error || "The tool call failed."}
          </Text>
        </Field>
      ) : null}
      <Field label="Output">
        <Code block className="intx-activity-block">
          {run.output || (run.status === "error" ? "No output" : "Not recorded")}
        </Code>
      </Field>
    </Stack>
  );
}

function workflowJson(value: unknown): string {
  if (value === undefined) return "Not recorded";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function jobInputPreview(input: unknown): string {
  if (input === undefined || input === null) return "No input";
  if (typeof input === "string") return preview(input);
  try {
    const text = JSON.stringify(input);
    return preview(text);
  } catch {
    return "No input";
  }
}

function WorkflowJsonField({
  label,
  path,
  value,
}: {
  label: string;
  path: string;
  value: unknown;
}) {
  return (
    <CodeField
      label={label}
      path={path}
      language="json"
      value={workflowJson(value)}
      readOnly
      folding
      resizable={false}
      lineNumbers="off"
      minRows={10}
      maxRows={10}
    />
  );
}

function WorkflowSummary({
  workflow,
  jobs,
}: {
  workflow: WorkflowDetail["workflow"];
  jobs: WorkflowJob[];
}) {
  const latest = jobs[0] ?? null;
  const running = jobs.some((item) => item.status === "running");
  const status = running ? "running" : (latest?.status ?? "");
  const errors = jobs.filter((item) => item.status === "error").length;
  return (
    <Stack gap="sm">
      <Stack gap={2}>
        <Text fw={600}>{workflow.name}</Text>
        <Text size="xs" c="dimmed">
          {ownerLine(workflow)}
        </Text>
      </Stack>
      {status ? (
        <Group gap="xs">
          <Badge size="sm" variant="light" color={statusColor(status)}>
            {statusLabel(status)}
          </Badge>
        </Group>
      ) : null}
      <Field label="Last job">{latest ? absoluteTime(latest.createdAt) : "None"}</Field>
      {latest ? (
        <Field label="Last trigger">
          <Badge size="sm" variant="outline" color="gray">
            {latest.trigger}
          </Badge>
        </Field>
      ) : null}
      <Field label="Jobs">{jobs.length === 50 ? "The latest 50" : String(jobs.length)}</Field>
      <Field label="Failed">{String(errors)}</Field>
    </Stack>
  );
}

function WorkflowJobDetails({
  job,
  name,
  owner,
  now,
  workflowId,
  onJobUpdated,
}: {
  job: WorkflowJob;
  name: string;
  owner: string;
  now: number;
  workflowId: string;
  onJobUpdated: (job: WorkflowJob) => void;
}) {
  const [openSteps, setOpenSteps] = useState<Record<string, boolean>>({});
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);

  useEffect(() => {
    setOpenSteps({});
    setStopError(null);
  }, [job.id]);

  async function markStopped() {
    if (job.status !== "running") return;
    if (!window.confirm("Mark this job as stopped? Use this when the platform job ended but the status stayed on running.")) {
      return;
    }
    setStopping(true);
    setStopError(null);
    try {
      const body = await api<{ job: WorkflowJob }>(`/api/workflows/${workflowId}/jobs/${job.id}/stop`, { method: "POST" });
      onJobUpdated(body.job);
    } catch (err) {
      setStopError(messageOf(err));
    } finally {
      setStopping(false);
    }
  }

  return (
    <Stack gap="sm">
      <Stack gap={2}>
        <Text fw={600}>{name}</Text>
        <Text size="xs" c="dimmed">
          {owner}
        </Text>
      </Stack>
      <Group gap="xs">
        <Badge size="sm" variant="light" color={statusColor(job.status)}>
          {statusLabel(job.status)}
        </Badge>
        <Badge size="sm" variant="outline" color="gray">
          {job.trigger}
        </Badge>
        {job.status === "running" ? (
          <Button variant="default" size="compact-xs" loading={stopping} onClick={() => void markStopped()}>
            Mark stopped
          </Button>
        ) : null}
      </Group>
      {stopError ? (
        <Text size="sm" c="red">
          {stopError}
        </Text>
      ) : null}
      <Field label="Started">{absoluteTime(job.createdAt)}</Field>
      <Field label="Finished">{job.finishedAt ? absoluteTime(job.finishedAt) : "Still going"}</Field>
      <Field label="Duration">
        {job.finishedAt || job.status === "running"
          ? formatDuration(job.createdAt, job.finishedAt, now) || "Not recorded"
          : "Not recorded"}
      </Field>
      {job.error ? (
        <Field label="Error">
          <Text size="sm" c="red">
            {job.error}
          </Text>
        </Field>
      ) : null}
      <WorkflowJsonField label="Input" path={`activity-workflow://${job.id}/input.json`} value={job.input} />
      <Stack gap={6}>
        <Text size="xs" c="dimmed" fw={600}>
          Steps
        </Text>
        {job.steps.length === 0 ? (
          <Text size="sm" c="dimmed">
            No steps recorded.
          </Text>
        ) : (
          job.steps.map((step) => {
            const open = openSteps[step.id] === true;
            return (
              <Paper key={step.id} px="xs" py={6} radius="md" withBorder bg="var(--mantine-color-gray-0)">
                <UnstyledButton
                  onClick={() => setOpenSteps((current) => ({ ...current, [step.id]: !current[step.id] }))}
                  aria-expanded={open}
                  w="100%"
                >
                  <Group justify="space-between" wrap="nowrap" gap="xs" w="100%">
                    <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                      <Text size="sm" fw={600} truncate style={{ minWidth: 0 }}>
                        {step.name}
                      </Text>
                      <Badge size="xs" variant="light" color={statusColor(step.status)}>
                        {statusLabel(step.status)}
                      </Badge>
                    </Group>
                    <IconChevronRight
                      size={14}
                      stroke={1.5}
                      aria-hidden
                      style={{ flexShrink: 0, transform: open ? "rotate(90deg)" : undefined }}
                    />
                  </Group>
                </UnstyledButton>
                <Collapse expanded={open} keepMounted={false}>
                  <Stack gap="xs" pt="xs">
                    {step.error ? (
                      <Text size="sm" c="red">
                        {step.error}
                      </Text>
                    ) : null}
                    <WorkflowJsonField
                      label="Input"
                      path={`activity-workflow://${job.id}/steps/${step.id}/input.json`}
                      value={step.input}
                    />
                    <WorkflowJsonField
                      label="Output"
                      path={`activity-workflow://${job.id}/steps/${step.id}/output.json`}
                      value={step.output}
                    />
                  </Stack>
                </Collapse>
              </Paper>
            );
          })
        )}
      </Stack>
      <WorkflowJsonField label="Output" path={`activity-workflow://${job.id}/output.json`} value={job.output} />
    </Stack>
  );
}

function WorkflowActivity({
  loaded,
  error,
  detail,
  selectedWorkflowId,
  workflows,
  selectedJobId,
  onSelectJob,
  asideOpen,
  onAsideOpen,
  now,
  onJobUpdated,
}: {
  loaded: boolean;
  error: string | null;
  detail: WorkflowDetail | null;
  selectedWorkflowId: string | null;
  workflows: WorkflowActivityItem[];
  selectedJobId: string | null;
  onSelectJob: (id: string | null) => void;
  asideOpen: boolean;
  onAsideOpen: (open: boolean) => void;
  now: number;
  onJobUpdated: (job: WorkflowJob) => void;
}) {
  const selectedJob = detail?.jobs.find((item) => item.id === selectedJobId) ?? null;
  const ownerText = detail ? ownerLine(detail.workflow) : "";
  return (
    <Box className={selectedWorkflowId ? "intx-page intx-page--interface" : "intx-page intx-page--empty"}>
      {error ? (
        <Alert color="red" title="Something went wrong" m="sm">
          {error}
        </Alert>
      ) : null}
      {!selectedWorkflowId ? (
        <EmptyBody
          picture="agent"
          sentence={
            !loaded
              ? "Loading activity."
              : "A workflow job shows up here after Test, a schedule, an API call, an agent, an app, or MCP."
          }
        />
      ) : (
        <InterfaceWorkspace
          asideOpen={asideOpen}
          onToggleAside={() => onAsideOpen(!asideOpen)}
          aside={
            <Tabs value="details" className="intx-interface-tabs">
              <div className="intx-interface-aside-bar">
                <Tabs.List>
                  <Tabs.Tab value="details">Details</Tabs.Tab>
                </Tabs.List>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="sm"
                  aria-label={asideOpen ? "Close sidebar" : "Open sidebar"}
                  aria-expanded={asideOpen}
                  onClick={() => onAsideOpen(!asideOpen)}
                >
                  {asideOpen ? <IconChevronRight size={16} stroke={1.5} /> : <IconChevronLeft size={16} stroke={1.5} />}
                </ActionIcon>
              </div>
              <Tabs.Panel value="details" className="intx-interface-tab">
                <ScrollArea type="auto" offsetScrollbars p="sm">
                  {detail && selectedJob ? (
                    <WorkflowJobDetails
                      job={selectedJob}
                      name={detail.workflow.name}
                      owner={ownerText}
                      now={now}
                      workflowId={detail.workflow.id}
                      onJobUpdated={onJobUpdated}
                    />
                  ) : detail ? (
                    <WorkflowSummary workflow={detail.workflow} jobs={detail.jobs} />
                  ) : (
                    <Center flex={1}>
                      <Loader size="sm" />
                    </Center>
                  )}
                </ScrollArea>
              </Tabs.Panel>
            </Tabs>
          }
        >
          <Box className="intx-interface-stage intx-activity-stage">
            <div className="intx-activity-head">
              <Text fw={600}>
                {detail?.workflow.name ?? workflows.find((item) => item.id === selectedWorkflowId)?.name}
              </Text>
              <Text size="xs" c="dimmed">
                {detail ? ownerText : "Loading jobs"}
              </Text>
            </div>
            {!detail ? (
              <Center flex={1}>
                <Loader size="sm" />
              </Center>
            ) : (
              <ScrollArea flex={1} type="auto" offsetScrollbars>
                <Stack gap={2} className="intx-activity-runs">
                  {detail.jobs.map((item) => (
                    <UnstyledButton
                      key={item.id}
                      className={`intx-activity-run${item.id === selectedJobId ? " intx-activity-run--active" : ""}`}
                      aria-pressed={item.id === selectedJobId}
                      onClick={() => {
                        onSelectJob(item.id === selectedJobId ? null : item.id);
                        onAsideOpen(true);
                      }}
                    >
                      <Group justify="space-between" wrap="nowrap" gap="xs">
                        <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                          <Badge size="xs" variant="light" color={statusColor(item.status)}>
                            {statusLabel(item.status)}
                          </Badge>
                          <Badge size="xs" variant="outline" color="gray">
                            {item.trigger}
                          </Badge>
                        </Group>
                        <Text size="xs" c="dimmed" style={{ flex: "none" }}>
                          {relativeTime(item.createdAt, now)}
                        </Text>
                      </Group>
                      <Text size="xs" c="dimmed" truncate mt={4}>
                        {jobInputPreview(item.input)}
                      </Text>
                    </UnstyledButton>
                  ))}
                  {detail.jobs.length === 0 ? (
                    <Text size="xs" c="dimmed" px="xs" py={6}>
                      No jobs in this list.
                    </Text>
                  ) : null}
                  {detail.jobs.length === 50 ? (
                    <Text size="xs" c="dimmed" px="xs" py={6}>
                      The latest 50 jobs.
                    </Text>
                  ) : null}
                </Stack>
              </ScrollArea>
            )}
          </Box>
        </InterfaceWorkspace>
      )}
    </Box>
  );
}

function statusLabel(status: string): string {
  if (status === "queued") return "Queued";
  if (status === "running") return "Running";
  if (status === "done") return "Done";
  if (status === "error") return "Failed";
  return status;
}

function statusColor(status: string): string {
  if (status === "queued") return "yellow";
  if (status === "running") return "blue";
  if (status === "done") return "green";
  if (status === "error") return "red";
  return "gray";
}

function ownerLine(agent: { ownerName: string; ownerEmail: string }): string {
  const name = agent.ownerName.trim();
  if (!name || name === agent.ownerEmail) return agent.ownerEmail;
  return `${name} · ${agent.ownerEmail}`;
}

function toolCallSummary(names: string[]): string[] {
  const counts = new Map<string, number>();
  const order: string[] = [];
  for (const name of names) {
    const label = name.trim();
    if (!label) continue;
    if (!counts.has(label)) order.push(label);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return order.map((name) => {
    const count = counts.get(name) ?? 1;
    return count > 1 ? `${name} × ${count}` : name;
  });
}

function durationLabel(run: ActivityRun, nowMs: number): string {
  if (run.status === "queued") return "Waiting";
  if (!run.finishedAt && run.status !== "running") return "Not recorded";
  return formatDuration(run.createdAt, run.finishedAt, nowMs);
}

function turnsLabel(run: ActivityRun): string {
  if (run.status === "queued") return "Waiting";
  if (run.turns !== null) return String(run.turns);
  return run.status === "running" ? "0" : "Not recorded";
}

function formatTokenCount(value: number): string {
  return value.toLocaleString();
}

function formatCostUsd(value: number): string {
  if (value >= 1) return `$${value.toFixed(2)}`;
  if (value >= 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(6)}`;
}

function modelLabel(provider: string, model: string): string {
  const id = model.trim();
  if (!id) return "Not recorded";
  const who = provider.trim();
  return who ? `${who} · ${id}` : id;
}

function tokensLabel(prompt: number | null, completion: number | null, total: number | null): string {
  if (total === null && prompt === null && completion === null) return "Not recorded";
  if (prompt !== null && completion !== null) {
    return `${formatTokenCount(prompt)} in · ${formatTokenCount(completion)} out · ${formatTokenCount(total ?? prompt + completion)} total`;
  }
  if (total !== null) return `${formatTokenCount(total)} total`;
  return "Not recorded";
}

function costLabel(costUsd: number | null): string {
  if (costUsd === null) return "Not recorded";
  return formatCostUsd(costUsd);
}

function turnOptionLabel(turn: ActivityTurn): string {
  if (turn.turn < 1) return "Tool calls";
  return `Turn ${turn.turn}`;
}

function turnToolsLabel(count: number): string {
  if (count === 0) return "No tool calls";
  if (count === 1) return "1 tool call";
  return `${count} tool calls`;
}

function turnHasContent(turn: ActivityTurn): boolean {
  return Boolean(turn.thought || turn.text || turn.reply || turn.tools.length > 0);
}

function preview(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return "No input";
  if (line.length <= 140) return line;
  return `${line.slice(0, 139)}…`;
}

type CostFilterCatalog = {
  lockedUserId: string;
  groups: { id: string; name: string }[];
  users: { id: string; label: string }[];
  tools: { key: string; name: string }[];
  models: { id: string; label: string }[];
  agents: { id: string; name: string }[];
  apps: { id: string; name: string }[];
  workflows: { id: string; name: string }[];
};

function CostFilterSelect({
  label,
  data,
  value,
  onChange,
}: {
  label: string;
  data: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      label={label}
      placeholder="All"
      data={data}
      value={value || null}
      searchable={data.length > 8}
      clearable
      nothingFoundMessage={`No ${label.toLowerCase()}`}
      comboboxProps={{ withinPortal: true }}
      onChange={(next) => onChange(next ?? "")}
    />
  );
}

function CostActivity() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [groupId, setGroupId] = useState("");
  const [userId, setUserId] = useState("");
  const [tool, setTool] = useState("");
  const [model, setModel] = useState("");
  const [agent, setAgent] = useState("");
  const [app, setApp] = useState("");
  const [workflow, setWorkflow] = useState("");
  const [filters, setFilters] = useState<CostFilterCatalog | null>(null);
  const [summary, setSummary] = useState<{
    usd: number;
    promptTokens: number;
    completionTokens: number;
    byConsumer: { kind: string; usd: number }[];
    byResource: { kind: string; id: string; usd: number }[];
  } | null>(null);
  const [events, setEvents] = useState<
    {
      id: string;
      createdAt: string;
      amountUsd: number;
      resourceKind: string;
      resourceId: string;
      consumerKind: string;
      consumerId: string;
      personId: string;
      trigger: string;
    }[]
  >([]);
  const [alerts, setAlerts] = useState<{ scopeKind: string; scopeId: string; level: string }[]>([]);
  const [error, setError] = useState<string | null>(null);

  function query(): string {
    const params = new URLSearchParams();
    if (from) params.set("from", new Date(from).toISOString());
    if (to) params.set("to", new Date(to).toISOString());
    if (groupId.trim()) params.set("groupId", groupId.trim());
    if (userId.trim()) params.set("userId", userId.trim());
    if (tool.trim()) params.set("tool", tool.trim());
    if (model.trim()) params.set("model", model.trim());
    if (agent.trim()) params.set("agent", agent.trim());
    if (app.trim()) params.set("app", app.trim());
    if (workflow.trim()) params.set("workflow", workflow.trim());
    const text = params.toString();
    return text ? `?${text}` : "";
  }

  useEffect(() => {
    api<CostFilterCatalog>("/api/activities/cost/filters")
      .then((body) => setFilters(body))
      .catch((err: unknown) => setError(messageOf(err)));
  }, []);

  useEffect(() => {
    let cancel = false;
    const suffix = query();
    setError(null);
    Promise.all([
      api<{ summary: NonNullable<typeof summary>; alerts: typeof alerts }>(`/api/activities/cost/summary${suffix}`),
      api<{ events: typeof events }>(`/api/activities/cost/events${suffix}`),
    ])
      .then(([sum, list]) => {
        if (cancel) return;
        setSummary(sum.summary);
        setAlerts(sum.alerts ?? []);
        setEvents(list.events);
      })
      .catch((err: unknown) => {
        if (!cancel) setError(messageOf(err));
      });
    return () => {
      cancel = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, groupId, userId, tool, model, agent, app, workflow]);

  return (
    <ScrollArea className="intx-page" type="auto" offsetScrollbars>
      <Stack gap="md" p="md">
        {alerts.length > 0 ? (
          <Alert color="yellow" title="A monthly limit was crossed">
            {alerts.map((item) => `${item.level}: ${item.scopeKind} ${item.scopeId}`.trim()).join(" · ")}
          </Alert>
        ) : null}
        {error ? <Alert color="red">{error}</Alert> : null}
        <Group grow align="flex-end">
          <TextInput label="From" type="date" value={from} onChange={(event) => setFrom(event.currentTarget.value)} />
          <TextInput label="To" type="date" value={to} onChange={(event) => setTo(event.currentTarget.value)} />
          <CostFilterSelect
            label="Group"
            data={(filters?.groups ?? []).map((item) => ({ value: item.id, label: item.name }))}
            value={groupId}
            onChange={setGroupId}
          />
          {filters?.lockedUserId ? (
            <Select
              label="User"
              data={[
                {
                  value: filters.lockedUserId,
                  label:
                    filters.users.find((item) => item.id === filters.lockedUserId)?.label ?? filters.lockedUserId,
                },
              ]}
              value={filters.lockedUserId}
              allowDeselect={false}
              disabled
            />
          ) : (
            <CostFilterSelect
              label="User"
              data={(filters?.users ?? []).map((item) => ({ value: item.id, label: item.label }))}
              value={userId}
              onChange={setUserId}
            />
          )}
        </Group>
        <Group grow align="flex-end">
          <CostFilterSelect
            label="Tool"
            data={(filters?.tools ?? []).map((item) => ({ value: item.key, label: item.name }))}
            value={tool}
            onChange={setTool}
          />
          <CostFilterSelect
            label="Model"
            data={(filters?.models ?? []).map((item) => ({ value: item.id, label: item.label }))}
            value={model}
            onChange={setModel}
          />
          <CostFilterSelect
            label="Agent"
            data={(filters?.agents ?? []).map((item) => ({ value: item.id, label: item.name }))}
            value={agent}
            onChange={setAgent}
          />
          <CostFilterSelect
            label="App"
            data={(filters?.apps ?? []).map((item) => ({ value: item.id, label: item.name }))}
            value={app}
            onChange={setApp}
          />
          <CostFilterSelect
            label="Workflow"
            data={(filters?.workflows ?? []).map((item) => ({ value: item.id, label: item.name }))}
            value={workflow}
            onChange={setWorkflow}
          />
        </Group>
        {summary ? (
          <Paper withBorder p="md">
            <Text fw={600}>Total {formatCostUsd(summary.usd)}</Text>
            <Text size="sm" c="dimmed">
              {formatTokenCount(summary.promptTokens)} input tokens · {formatTokenCount(summary.completionTokens)} output tokens
            </Text>
            <Text size="sm" mt="xs">
              {summary.byConsumer.map((item) => `${item.kind} ${formatCostUsd(item.usd)}`).join(" · ") || "No spend in this range."}
            </Text>
            <Stack gap={4} mt="sm">
              {summary.byResource.map((item) => (
                <Text key={`${item.kind}:${item.id}`} size="sm">
                  {item.kind} {item.id} · {formatCostUsd(item.usd)}
                </Text>
              ))}
            </Stack>
          </Paper>
        ) : (
          <Loader size="sm" />
        )}
        <Stack gap="xs">
          {events.map((event) => (
            <Paper key={event.id} withBorder p="sm">
              <Text size="sm" fw={600}>
                {formatCostUsd(event.amountUsd)} · {event.resourceKind} {event.resourceId}
              </Text>
              <Text size="xs" c="dimmed">
                {event.consumerKind}
                {event.consumerId ? ` ${event.consumerId}` : ""} · {event.trigger || "call"} · {event.personId || "No person"} ·{" "}
                {absoluteTime(event.createdAt)}
              </Text>
            </Paper>
          ))}
        </Stack>
      </Stack>
    </ScrollArea>
  );
}

export function ActivitiesPage({
  user,
  admin,
  sections,
}: {
  user: User;
  admin: boolean;
  sections: AppSection[];
}) {
  const [kind, setKind] = useState<ActivityKind>("agents");
  const [ownerId, setOwnerId] = useState("all");
  const [launcherId, setLauncherId] = useState("all");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [appCatalog, setAppCatalog] = useState<AppCatalog | null>(null);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [appDetail, setAppDetail] = useState<AppDetail | null>(null);
  const [loadedApps, setLoadedApps] = useState(false);
  const [toolCatalog, setToolCatalog] = useState<ToolCatalog | null>(null);
  const [selectedToolKey, setSelectedToolKey] = useState<string | null>(null);
  const [toolDetail, setToolDetail] = useState<ToolDetail | null>(null);
  const [selectedToolRunId, setSelectedToolRunId] = useState<string | null>(null);
  const [loadedTools, setLoadedTools] = useState(false);
  const [workflowCatalog, setWorkflowCatalog] = useState<WorkflowCatalog | null>(null);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [workflowDetail, setWorkflowDetail] = useState<WorkflowDetail | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [loadedWorkflows, setLoadedWorkflows] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asideOpen, setAsideOpen] = useState(true);
  const [asideTab, setAsideTab] = useState<string | null>("details");
  const [now, setNow] = useState(() => Date.now());
  const runningRef = useRef(false);
  const query = activityQuery(ownerId, launcherId);

  useEffect(() => {
    let cancel = false;
    let timer = 0;
    if (kind !== "agents") return;
    async function pull() {
      try {
        const body = await api<Catalog>(`/api/activities${query}`);
        if (cancel) return;
        runningRef.current = body.agents.some((agent) => agent.running);
        setCatalog(body);
        setNow(Date.now());
        setError(null);
      } catch (err) {
        if (!cancel) setError(messageOf(err));
      } finally {
        if (!cancel) setLoaded(true);
      }
    }
    function schedule() {
      timer = window.setTimeout(() => {
        if (cancel) return;
        if (document.hidden) {
          schedule();
          return;
        }
        void pull().finally(() => {
          if (!cancel) schedule();
        });
      }, runningRef.current ? 2000 : 5000);
    }
    void pull().finally(() => {
      if (!cancel) schedule();
    });
    return () => {
      cancel = true;
      window.clearTimeout(timer);
    };
  }, [query, kind]);

  useEffect(() => {
    if (kind !== "agents" || !catalog) return;
    if (ownerId !== "all" && !catalog.owners.some((owner) => owner.id === ownerId)) setOwnerId("all");
    if (launcherId !== "all" && !catalog.launchers.some((launcher) => launcher.id === launcherId)) {
      setLauncherId("all");
    }
    setSelectedAgentId((current) =>
      current && catalog.agents.some((agent) => agent.id === current) ? current : null,
    );
  }, [catalog, ownerId, launcherId, kind]);

  useEffect(() => {
    if (kind !== "agents" || !selectedAgentId) {
      setDetail(null);
      return;
    }
    setDetail(null);
    let cancel = false;
    let timer = 0;
    const agentId = selectedAgentId;
    async function pull() {
      try {
        const body = await api<Detail>(`/api/activities/${agentId}${query}`);
        if (cancel) return;
        setDetail(body);
        if (body.runs.some((run) => run.status === "running" || run.status === "queued")) runningRef.current = true;
      } catch (err) {
        if (cancel) return;
        setDetail(null);
        if (messageOf(err) !== "Agent not found.") setError(messageOf(err));
      }
    }
    function schedule() {
      timer = window.setTimeout(() => {
        if (cancel) return;
        if (document.hidden) {
          schedule();
          return;
        }
        void pull().finally(() => {
          if (!cancel) schedule();
        });
      }, runningRef.current ? 2000 : 5000);
    }
    void pull().finally(() => {
      if (!cancel) schedule();
    });
    return () => {
      cancel = true;
      window.clearTimeout(timer);
    };
  }, [selectedAgentId, query, kind]);

  const detailRunning = detail?.runs.some((run) => run.status === "running") ?? false;
  useEffect(() => {
    if (!detailRunning) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [detailRunning]);

  const ownerOnly = ownerId === "all" ? "" : `?owner=${encodeURIComponent(ownerId)}`;

  useEffect(() => {
    if (kind !== "apps") return;
    let cancel = false;
    api<AppCatalog>(`/api/activities/apps${ownerOnly}`)
      .then((body) => {
        if (cancel) return;
        setAppCatalog(body);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancel) setError(messageOf(err));
      })
      .finally(() => {
        if (!cancel) setLoadedApps(true);
      });
    return () => {
      cancel = true;
    };
  }, [kind, ownerOnly]);

  useEffect(() => {
    if (kind !== "apps") return;
    if (!appCatalog) return;
    if (ownerId !== "all" && !appCatalog.owners.some((owner) => owner.id === ownerId)) setOwnerId("all");
    setSelectedAppId((current) => (current && appCatalog.apps.some((app) => app.id === current) ? current : null));
  }, [appCatalog, ownerId, kind]);

  useEffect(() => {
    if (kind !== "apps" || !selectedAppId) {
      setAppDetail(null);
      return;
    }
    let cancel = false;
    const appId = selectedAppId;
    api<AppDetail>(`/api/activities/apps/${appId}${ownerOnly}`)
      .then((body) => {
        if (!cancel) setAppDetail(body);
      })
      .catch((err: unknown) => {
        if (cancel) return;
        setAppDetail(null);
        if (messageOf(err) !== "App not found.") setError(messageOf(err));
      });
    return () => {
      cancel = true;
    };
  }, [kind, selectedAppId, ownerOnly]);

  useEffect(() => {
    if (kind !== "tools") return;
    let cancel = false;
    api<ToolCatalog>("/api/activities/tools")
      .then((body) => {
        if (cancel) return;
        setToolCatalog(body);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancel) setError(messageOf(err));
      })
      .finally(() => {
        if (!cancel) setLoadedTools(true);
      });
    return () => {
      cancel = true;
    };
  }, [kind]);

  useEffect(() => {
    if (kind !== "tools" || !toolCatalog) return;
    setSelectedToolKey((current) =>
      current && toolCatalog.tools.some((tool) => tool.key === current) ? current : null,
    );
  }, [toolCatalog, kind]);

  useEffect(() => {
    if (kind !== "tools" || !selectedToolKey) {
      setToolDetail(null);
      setSelectedToolRunId(null);
      return;
    }
    let cancel = false;
    const toolKey = selectedToolKey;
    api<ToolDetail>(`/api/activities/tools/${encodeURIComponent(toolKey)}`)
      .then((body) => {
        if (cancel) return;
        setToolDetail(body);
        setSelectedToolRunId((current) =>
          current && body.runs.some((run) => run.id === current) ? current : null,
        );
      })
      .catch((err: unknown) => {
        if (cancel) return;
        setToolDetail(null);
        setSelectedToolRunId(null);
        if (messageOf(err) !== "Tool not found.") setError(messageOf(err));
      });
    return () => {
      cancel = true;
    };
  }, [kind, selectedToolKey]);

  const workflowOwner = ownerId === "all" ? "" : `?owner=${encodeURIComponent(ownerId)}`;

  useEffect(() => {
    if (kind !== "workflows") return;
    let cancel = false;
    api<WorkflowCatalog>(`/api/activities/workflows${workflowOwner}`)
      .then((body) => {
        if (cancel) return;
        setWorkflowCatalog(body);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancel) setError(messageOf(err));
      })
      .finally(() => {
        if (!cancel) setLoadedWorkflows(true);
      });
    return () => {
      cancel = true;
    };
  }, [kind, workflowOwner]);

  useEffect(() => {
    if (kind !== "workflows" || !workflowCatalog) return;
    if (ownerId !== "all" && !workflowCatalog.owners.some((owner) => owner.id === ownerId)) setOwnerId("all");
    setSelectedWorkflowId((current) =>
      current && workflowCatalog.workflows.some((workflow) => workflow.id === current) ? current : null,
    );
  }, [workflowCatalog, ownerId, kind]);

  useEffect(() => {
    if (kind !== "workflows" || !selectedWorkflowId) {
      setWorkflowDetail(null);
      setSelectedJobId(null);
      return;
    }
    setWorkflowDetail(null);
    setSelectedJobId(null);
    let cancel = false;
    const workflowId = selectedWorkflowId;
    api<WorkflowDetail>(`/api/activities/workflows/${workflowId}${workflowOwner}`)
      .then((body) => {
        if (cancel) return;
        setWorkflowDetail(body);
        setSelectedJobId((current) =>
          current && body.jobs.some((job) => job.id === current) ? current : null,
        );
      })
      .catch((err: unknown) => {
        if (cancel) return;
        setWorkflowDetail(null);
        setSelectedJobId(null);
        if (messageOf(err) !== "Workflow not found.") setError(messageOf(err));
      });
    return () => {
      cancel = true;
    };
  }, [kind, selectedWorkflowId, workflowOwner]);

  const workflowJobsRunning = workflowDetail?.jobs.some((job) => job.status === "running") ?? false;
  useEffect(() => {
    if (kind !== "workflows" || !workflowJobsRunning) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [kind, workflowJobsRunning]);

  const agents = catalog?.agents ?? [];
  const apps = appCatalog?.apps ?? [];
  const tools = toolCatalog?.tools ?? [];
  const workflows = workflowCatalog?.workflows ?? [];
  const listLoaded =
    kind === "agents"
      ? loaded
      : kind === "apps"
        ? loadedApps
        : kind === "workflows"
          ? loadedWorkflows
          : kind === "tools"
            ? loadedTools
            : true;
  const listItems =
    kind === "cost"
      ? []
      : kind === "agents"
      ? agents.map((agent) => ({
          id: agent.id,
          name: agent.name,
          description: [
            admin ? agent.ownerEmail : "",
            agent.running ? "Running" : statusLabel(agent.lastStatus),
            relativeTime(agent.lastRunAt, now),
          ]
            .filter(Boolean)
            .join(" · "),
          running: agent.running,
        }))
      : kind === "apps"
        ? apps.map((app) => ({
            id: app.id,
            name: app.name,
            description: [
              admin ? app.ownerEmail : "",
              `${app.opens} opens`,
              relativeTime(app.lastAt, now),
            ]
              .filter(Boolean)
              .join(" · "),
            running: false,
          }))
        : kind === "workflows"
          ? workflows.map((workflow) => ({
              id: workflow.id,
              name: workflow.name,
              description: [
                admin ? workflow.ownerEmail : "",
                workflow.running ? "Running" : `${workflow.jobs} jobs`,
                workflow.errors ? `${workflow.errors} failed` : "",
                relativeTime(workflow.lastAt, now),
              ]
                .filter(Boolean)
                .join(" · "),
              running: workflow.running,
            }))
          : tools.map((tool) => ({
              id: tool.key,
              name: tool.name,
              description: [`${tool.calls} calls`, tool.errors ? `${tool.errors} failed` : "", relativeTime(tool.lastAt, now)]
                .filter(Boolean)
                .join(" · "),
              running: false,
            }));
  const selectedId =
    kind === "agents"
      ? selectedAgentId
      : kind === "apps"
        ? selectedAppId
        : kind === "workflows"
          ? selectedWorkflowId
          : kind === "tools"
            ? selectedToolKey
            : null;
  const agentDetail = detail?.agent.id === selectedAgentId ? detail : null;
  const selectedRun = agentDetail?.runs.find((run) => run.id === selectedRunId) ?? null;
  const activeAsideTab = selectedRun ? asideTab : "details";
  const emptyLabel =
    kind === "cost"
      ? "Spending is shown for the filters above the list."
      : kind === "apps"
      ? apps.length === 0
        ? "No app opens yet."
        : "No apps match this owner."
      : kind === "tools"
        ? "No tool calls yet."
        : kind === "workflows"
          ? workflows.length === 0
            ? "No workflow jobs yet."
            : "No workflows match this owner."
          : catalog &&
              agents.length === 0 &&
              launcherId === "all" &&
              (admin ? ownerId === "all" && catalog.owners.length === 0 : catalog.launchers.length === 0)
            ? "No runs yet."
            : "No agents match these filters.";

  return (
    <IntxShell
      section="activities"
      user={user}
      admin={admin}
      sections={sections}
      kind={kind}
      onKind={(next) => {
        setKind(next);
        setError(null);
      }}
      owners={
        kind === "apps" ? (appCatalog?.owners ?? []) : kind === "workflows" ? (workflowCatalog?.owners ?? []) : (catalog?.owners ?? [])
      }
      launchers={catalog?.launchers ?? []}
      ownerId={ownerId}
      launcherId={launcherId}
      onOwner={(id) => {
        setOwnerId(id);
        setSelectedRunId(null);
      }}
      onLauncher={(id) => {
        setLauncherId(id);
        setSelectedRunId(null);
      }}
      agents={listItems}
      loadingAgents={!listLoaded}
      emptyLabel={emptyLabel}
      selectedAgentId={selectedId}
      onSelectAgent={(id) => {
        if (kind === "apps") setSelectedAppId(id);
        else if (kind === "tools") {
          setSelectedToolKey(id);
          setSelectedToolRunId(null);
        } else if (kind === "workflows") {
          setSelectedWorkflowId(id);
          setSelectedJobId(null);
        } else setSelectedAgentId(id);
        setSelectedRunId(null);
        setAsideOpen(true);
      }}
    >
      {kind === "cost" ? (
        <CostActivity />
      ) : kind === "workflows" ? (
        <WorkflowActivity
          loaded={listLoaded}
          error={error}
          detail={workflowDetail?.workflow.id === selectedWorkflowId ? workflowDetail : null}
          selectedWorkflowId={selectedWorkflowId}
          workflows={workflows}
          selectedJobId={selectedJobId}
          onSelectJob={setSelectedJobId}
          asideOpen={asideOpen}
          onAsideOpen={setAsideOpen}
          now={now}
          onJobUpdated={(job) =>
            setWorkflowDetail((current) =>
              current ? { ...current, jobs: current.jobs.map((item) => (item.id === job.id ? job : item)) } : current,
            )
          }
        />
      ) : kind === "tools" ? (
        <ToolActivity
          loaded={listLoaded}
          error={error}
          tool={toolDetail?.tool.key === selectedToolKey ? toolDetail : null}
          selectedRunId={selectedToolRunId}
          onSelectRun={setSelectedToolRunId}
          asideOpen={asideOpen}
          onAsideOpen={setAsideOpen}
          now={now}
        />
      ) : kind === "apps" ? (
        <PlatformActivity
          loaded={listLoaded}
          error={error}
          selected={Boolean(selectedId)}
          app={appDetail?.app.id === selectedAppId ? appDetail : null}
        />
      ) : (
      <Box className={selectedAgentId ? "intx-page intx-page--interface" : "intx-page intx-page--empty"}>
        {error ? (
          <Alert color="red" title="Something went wrong" m="sm">
            {error}
          </Alert>
        ) : null}
        {!selectedAgentId ? (
          <EmptyBody
            picture="agent"
            sentence={
              !loaded
                ? "Loading runs."
                : emptyLabel === "No runs yet."
                  ? "An agent run shows up here after a chat, a schedule, an API call, a function call, an app call, or an MCP call."
                  : "Select an agent to see its runs."
            }
          />
        ) : (
          <InterfaceWorkspace
            asideOpen={asideOpen}
            onToggleAside={() => setAsideOpen((open) => !open)}
            aside={
              <Tabs value={activeAsideTab} onChange={setAsideTab} className="intx-interface-tabs">
                <div className="intx-interface-aside-bar">
                  <Tabs.List>
                    <Tabs.Tab value="details">Details</Tabs.Tab>
                    {selectedRun ? <Tabs.Tab value="turns">Turns</Tabs.Tab> : null}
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
                <Tabs.Panel value="details" className="intx-interface-tab">
                  {agentDetail && selectedRun ? (
                    <ScrollArea type="auto" offsetScrollbars p="sm">
                      <RunDetails
                        run={selectedRun}
                        owner={ownerLine(agentDetail.agent)}
                        name={agentDetail.agent.name}
                        now={now}
                      />
                    </ScrollArea>
                  ) : agentDetail ? (
                    <ScrollArea type="auto" offsetScrollbars p="sm">
                      <AgentDetails agent={agentDetail.agent} runs={agentDetail.runs} />
                    </ScrollArea>
                  ) : (
                    <Center flex={1}>
                      <Loader size="sm" />
                    </Center>
                  )}
                </Tabs.Panel>
                {selectedRun ? (
                  <Tabs.Panel value="turns" className="intx-interface-tab">
                    <ScrollArea type="auto" offsetScrollbars p="sm">
                      <RunTurns key={selectedRun.id} run={selectedRun} />
                    </ScrollArea>
                  </Tabs.Panel>
                ) : null}
              </Tabs>
            }
          >
            <Box className="intx-interface-stage intx-activity-stage">
              <div className="intx-activity-head">
                <Text fw={600}>{agentDetail?.agent.name ?? agents.find((agent) => agent.id === selectedAgentId)?.name}</Text>
                <Text size="xs" c="dimmed">
                  {agentDetail ? ownerLine(agentDetail.agent) : "Loading runs"}
                </Text>
              </div>
              {!agentDetail ? (
                <Center flex={1}>
                  <Loader size="sm" />
                </Center>
              ) : (
                <ScrollArea flex={1} type="auto" offsetScrollbars>
                  <Stack gap={2} className="intx-activity-runs">
                    {agentDetail.runs.map((run) => (
                      <UnstyledButton
                        key={run.id}
                        className={`intx-activity-run${run.id === selectedRunId ? " intx-activity-run--active" : ""}`}
                        aria-pressed={run.id === selectedRunId}
                        onClick={() => {
                          setSelectedRunId((current) => (current === run.id ? null : run.id));
                          setAsideOpen(true);
                        }}
                      >
                        <Group justify="space-between" wrap="nowrap" gap="xs">
                          <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
                            <Badge size="xs" variant="light" color={statusColor(run.status)}>
                              {statusLabel(run.status)}
                            </Badge>
                            <Badge size="xs" variant="outline" color="gray">
                              {run.trigger}
                            </Badge>
                            {run.startedBy ? (
                              <Text size="sm" truncate>
                                {run.startedBy}
                              </Text>
                            ) : null}
                          </Group>
                          <Text size="xs" c="dimmed" style={{ flex: "none" }}>
                            {relativeTime(run.createdAt, now)}
                          </Text>
                        </Group>
                        <Text size="xs" c="dimmed" truncate mt={4}>
                          {preview(run.input)}
                        </Text>
                      </UnstyledButton>
                    ))}
                    {agentDetail.runs.length === 50 ? (
                      <Text size="xs" c="dimmed" px="xs" py={6}>
                        The latest 50 runs.
                      </Text>
                    ) : null}
                  </Stack>
                </ScrollArea>
              )}
            </Box>
          </InterfaceWorkspace>
        )}
      </Box>
      )}
    </IntxShell>
  );
}

function AgentDetails({ agent, runs }: { agent: Detail["agent"]; runs: ActivityRun[] }) {
  const latest = runs[0] ?? null;
  const running = runs.some((run) => run.status === "running");
  const queued = runs.some((run) => run.status === "queued");
  const status = running ? "running" : queued ? "queued" : (latest?.status ?? "");
  return (
    <Stack gap="sm">
      <Stack gap={2}>
        <Text fw={600}>{agent.name}</Text>
        <Text size="xs" c="dimmed">
          {ownerLine(agent)}
        </Text>
      </Stack>
      {status ? (
        <Group gap="xs">
          <Badge size="sm" variant="light" color={statusColor(status)}>
            {statusLabel(status)}
          </Badge>
        </Group>
      ) : null}
      <Field label="Last run">{latest ? absoluteTime(latest.createdAt) : "None"}</Field>
      {latest ? <Field label="Last started by">{latest.launcher}</Field> : null}
      <Field label="Runs">{runs.length === 50 ? "The latest 50" : String(runs.length)}</Field>
    </Stack>
  );
}

function RunDetails({
  run,
  name,
  owner,
  now,
}: {
  run: ActivityRun;
  name: string;
  owner: string;
  now: number;
}) {
  const tools = run.tools === null && (run.status === "running" || run.status === "queued") ? [] : run.tools;
  return (
    <Stack gap="sm">
      <Stack gap={2}>
        <Text fw={600}>{name}</Text>
        <Text size="xs" c="dimmed">
          {owner}
        </Text>
      </Stack>
      <Group gap="xs">
        <Badge size="sm" variant="light" color={statusColor(run.status)}>
          {statusLabel(run.status)}
        </Badge>
      </Group>
      <Field label="How it started">{run.launcher}</Field>
      <Field label="Started">{absoluteTime(run.createdAt)}</Field>
      <Field label="Finished">{run.finishedAt ? absoluteTime(run.finishedAt) : "Still going"}</Field>
      <Field label="Duration">{durationLabel(run, now)}</Field>
      <Field label="Turns">{turnsLabel(run)}</Field>
      <Field label="Model">{modelLabel(run.provider, run.model)}</Field>
      <Field label="Tokens">{tokensLabel(run.promptTokens, run.completionTokens, run.totalTokens)}</Field>
      <Field label="Cost">{costLabel(run.costUsd)}</Field>
      <Field label="Tools">
        {tools === null ? (
          <Text size="sm" c="dimmed">
            Not recorded
          </Text>
        ) : tools.length === 0 ? (
          <Text size="sm" c="dimmed">
            None
          </Text>
        ) : (
          <Group gap={4}>
            {toolCallSummary(tools).map((label) => (
              <Badge key={label} size="sm" variant="light" color="gray">
                {label}
              </Badge>
            ))}
          </Group>
        )}
      </Field>
      <Field label="Input">
        <Code block className="intx-activity-block">
          {run.input || "No input"}
        </Code>
      </Field>
      {run.status === "error" ? (
        <Field label="Error">
          <Text size="sm" c="red">
            {run.error || "The run failed."}
          </Text>
        </Field>
      ) : (
        <ReplyField
          label="Output"
          text={run.output}
          empty={
            <Text size="sm" c="dimmed">
              {run.status === "queued"
                ? "This run is waiting for a slot."
                : run.status === "running"
                  ? "This run is still going."
                  : "The agent returned an empty reply."}
            </Text>
          }
        />
      )}
    </Stack>
  );
}

function RunTurns({ run }: { run: ActivityRun }) {
  const turnTools =
    run.turnTools === null && (run.status === "running" || run.status === "queued") ? [] : (run.turnTools ?? null);
  const defaultTurn = turnTools?.[0]?.turn ?? null;
  const [selectedTurn, setSelectedTurn] = useState<string | null>(
    defaultTurn === null ? null : String(defaultTurn),
  );
  const options =
    turnTools?.map((turn) => ({
      value: String(turn.turn),
      label: turnOptionLabel(turn),
    })) ?? [];
  const active =
    turnTools?.find((turn) => String(turn.turn) === selectedTurn) ?? turnTools?.[0] ?? null;
  const activeIndex = active && turnTools ? turnTools.findIndex((turn) => turn.turn === active.turn) : -1;

  if (turnTools === null) {
    return (
      <Text size="sm" c="dimmed">
        Not recorded
      </Text>
    );
  }
  if (turnTools.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {run.status === "queued"
          ? "This run is waiting for a slot."
          : run.status === "running"
            ? "This run has not finished a turn yet."
            : "No turns recorded."}
      </Text>
    );
  }

  function selectTurnAt(index: number) {
    const turn = turnTools?.[index];
    if (!turn) return;
    setSelectedTurn(String(turn.turn));
  }

  return (
    <Stack gap="sm">
      <Group gap={6} align="flex-end" wrap="nowrap">
        <ActionIcon
          variant="default"
          size="lg"
          aria-label="Previous turn"
          disabled={activeIndex <= 0}
          onClick={() => selectTurnAt(activeIndex - 1)}
        >
          <IconChevronLeft size={16} stroke={1.5} />
        </ActionIcon>
        <Select
          label="Turn"
          description="Each turn is one model reply: reasoning, optional text, then tool calls or the final reply."
          data={options}
          value={active ? String(active.turn) : null}
          onChange={setSelectedTurn}
          allowDeselect={false}
          style={{ flex: 1, minWidth: 0 }}
        />
        <ActionIcon
          variant="default"
          size="lg"
          aria-label="Next turn"
          disabled={activeIndex < 0 || activeIndex >= turnTools.length - 1}
          onClick={() => selectTurnAt(activeIndex + 1)}
        >
          <IconChevronRight size={16} stroke={1.5} />
        </ActionIcon>
      </Group>
      {active ? (
        <Stack gap="sm" key={active.turn}>
          {active.thought ? (
            <Field label="Reasoning">
              <Code block className="intx-activity-block">
                {active.thought}
              </Code>
            </Field>
          ) : null}
          {active.text && active.text !== active.reply ? (
            <Field label="Message">
              <Code block className="intx-activity-block">
                {active.text}
              </Code>
            </Field>
          ) : null}
          {active.reply ? <ReplyField label="Reply" text={active.reply} /> : null}
          <Field label="Model">
            {active.usage ? modelLabel(active.usage.provider, active.usage.model) : "Not recorded"}
          </Field>
          <Field label="Tokens">
            {active.usage
              ? tokensLabel(active.usage.promptTokens, active.usage.completionTokens, active.usage.totalTokens)
              : "Not recorded"}
          </Field>
          <Field label="Cost">{active.usage ? costLabel(active.usage.costUsd) : "Not recorded"}</Field>
          <Field label="Tools">
            <Text size="xs" c="dimmed" mb={active.tools.length > 0 ? 6 : 0}>
              {turnToolsLabel(active.tools.length)}
            </Text>
            {active.tools.length > 0 ? <TurnToolCalls tools={active.tools} /> : null}
          </Field>
          {!turnHasContent(active) ? (
            <Text size="sm" c="dimmed">
              Nothing was recorded for this turn.
            </Text>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  );
}

function TurnToolCalls({ tools }: { tools: ActivityToolCall[] }) {
  const [opened, setOpened] = useState<Record<number, boolean>>({});
  return (
    <Stack gap={6}>
      {tools.map((tool, index) => {
        const open = opened[index] ?? false;
        return (
          <Paper key={`${tool.name}-${index}`} p="xs" radius="md" withBorder bg="var(--mantine-color-gray-0)">
            <UnstyledButton
              onClick={() => setOpened((current) => ({ ...current, [index]: !open }))}
              aria-expanded={open}
              w="100%"
            >
              <Group justify="space-between" wrap="nowrap" gap="xs" w="100%">
                <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                  <IconTool size={12} stroke={1.5} aria-hidden style={{ flexShrink: 0 }} />
                  <Text size="xs" fw={600} truncate>
                    {tool.name}
                  </Text>
                </Group>
                <IconChevronRight
                  size={12}
                  stroke={1.5}
                  aria-hidden
                  style={{ flexShrink: 0, transform: open ? "rotate(90deg)" : undefined }}
                />
              </Group>
            </UnstyledButton>
            <Collapse expanded={open}>
              <Stack gap={6} mt={6}>
                <Stack gap={2}>
                  <Text size="xs" c="dimmed" fw={600}>
                    Input
                  </Text>
                  <Code block fz="xs" className="intx-activity-block">
                    {tool.input || "No input"}
                  </Code>
                </Stack>
                <Stack gap={2}>
                  <Text size="xs" c="dimmed" fw={600}>
                    Output
                  </Text>
                  <Code block fz="xs" className="intx-activity-block">
                    {tool.output || "No output"}
                  </Code>
                </Stack>
              </Stack>
            </Collapse>
          </Paper>
        );
      })}
    </Stack>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack gap={4}>
      <Text size="xs" c="dimmed" fw={600}>
        {label}
      </Text>
      {typeof children === "string" ? <Text size="sm">{children}</Text> : children}
    </Stack>
  );
}

function ReplyField({
  label,
  text,
  empty,
}: {
  label: string;
  text: string;
  empty?: ReactNode;
}) {
  const [raw, setRaw] = useState(false);
  if (!text) {
    return <Field label={label}>{empty ?? null}</Field>;
  }
  return (
    <Stack gap={4}>
      <Group justify="space-between" align="center" gap="xs" wrap="nowrap">
        <Text size="xs" c="dimmed" fw={600}>
          {label}
        </Text>
        <Checkbox
          size="xs"
          label="Raw"
          checked={raw}
          onChange={(event) => setRaw(event.currentTarget.checked)}
        />
      </Group>
      {raw ? (
        <Code block className="intx-activity-block">
          {text}
        </Code>
      ) : (
        <ActivityReplyView text={text} />
      )}
    </Stack>
  );
}

function ActivityReplyView({ text }: { text: string }) {
  const reply = readWidgetReply(text);
  if (reply?.type === "app" && typeof reply.content === "string") {
    return <AppReply appId={reply.content} input={reply.input ?? null} />;
  }
  const selection = reply?.type === SELECTION_WIDGET ? readSelectionModel(reply.content) : null;
  if (selection) return <SelectionWidget model={selection} disabled />;
  const select = reply?.type === SELECT_WIDGET ? readSelectModel(reply.content) : null;
  if (select) return <SelectWidget model={select} disabled />;
  const tasks = reply?.type === TASKS_WIDGET ? readTasksModel(reply.content) : null;
  if (tasks) return <TasksWidget model={tasks} disabled />;
  const widget = reply ? renderChatWidget(reply) : null;
  if (widget) return widget;
  if (!isJsonObjectText(text)) return <TextWidget content={text} />;
  return (
    <Code block className="intx-activity-block">
      {prettyJson(text)}
    </Code>
  );
}

function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
