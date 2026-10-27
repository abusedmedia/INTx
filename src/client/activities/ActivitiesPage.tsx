import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Center,
  Code,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Tabs,
  Text,
  UnstyledButton,
} from "@mantine/core";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, messageOf } from "../api";
import { absoluteTime, formatDuration, relativeTime } from "../chat/relative-time";
import type { AppSection } from "../sections";
import { EmptyBody } from "../shell/EmptyBody";
import { IntxShell } from "../shell/IntxShell";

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
type ActivityRun = {
  id: string;
  status: string;
  launcher: string;
  input: string;
  output: string;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  tools: string[] | null;
  turns: number | null;
};
type Catalog = { owners: ActivityOwner[]; launchers: ActivityLauncher[]; agents: ActivityAgent[] };
type Detail = { agent: { id: string; name: string; ownerEmail: string; ownerName: string }; runs: ActivityRun[] };

function activityQuery(ownerId: string, launcherId: string): string {
  const params = new URLSearchParams();
  if (ownerId !== "all") params.set("owner", ownerId);
  if (launcherId !== "all") params.set("launcher", launcherId);
  const text = params.toString();
  return text ? `?${text}` : "";
}

function statusLabel(status: string): string {
  if (status === "running") return "Running";
  if (status === "done") return "Done";
  if (status === "error") return "Failed";
  return status;
}

function statusColor(status: string): string {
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
  if (!run.finishedAt && run.status !== "running") return "Not recorded";
  return formatDuration(run.createdAt, run.finishedAt, nowMs);
}

function turnsLabel(run: ActivityRun): string {
  if (run.turns !== null) return String(run.turns);
  return run.status === "running" ? "0" : "Not recorded";
}

function preview(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return "No input";
  if (line.length <= 140) return line;
  return `${line.slice(0, 139)}…`;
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
  const [ownerId, setOwnerId] = useState("all");
  const [launcherId, setLauncherId] = useState("all");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asideOpen, setAsideOpen] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const runningRef = useRef(false);
  const query = activityQuery(ownerId, launcherId);

  useEffect(() => {
    let cancel = false;
    let timer = 0;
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
  }, [query]);

  useEffect(() => {
    if (!catalog) return;
    if (ownerId !== "all" && !catalog.owners.some((owner) => owner.id === ownerId)) setOwnerId("all");
    if (launcherId !== "all" && !catalog.launchers.some((launcher) => launcher.id === launcherId)) {
      setLauncherId("all");
    }
    setSelectedAgentId((current) =>
      current && catalog.agents.some((agent) => agent.id === current) ? current : null,
    );
  }, [catalog, ownerId, launcherId]);

  useEffect(() => {
    if (!selectedAgentId) {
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
        if (body.runs.some((run) => run.status === "running")) runningRef.current = true;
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
  }, [selectedAgentId, query]);

  const detailRunning = detail?.runs.some((run) => run.status === "running") ?? false;
  useEffect(() => {
    if (!detailRunning) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [detailRunning]);

  const agents = catalog?.agents ?? [];
  const agentDetail = detail?.agent.id === selectedAgentId ? detail : null;
  const selectedRun = agentDetail?.runs.find((run) => run.id === selectedRunId) ?? null;
  const emptyLabel =
    catalog && catalog.owners.length === 0 ? "No runs yet." : "No agents match these filters.";

  return (
    <IntxShell
      section="activities"
      user={user}
      admin={admin}
      sections={sections}
      owners={catalog?.owners ?? []}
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
      agents={agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        description: [
          agent.ownerEmail,
          agent.running ? "Running" : statusLabel(agent.lastStatus),
          relativeTime(agent.lastRunAt, now),
        ]
          .filter(Boolean)
          .join(" · "),
        running: agent.running,
      }))}
      loadingAgents={!loaded}
      emptyLabel={emptyLabel}
      selectedAgentId={selectedAgentId}
      onSelectAgent={(id) => {
        setSelectedAgentId(id);
        setSelectedRunId(null);
        setAsideOpen(true);
      }}
    >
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
                : catalog && catalog.owners.length === 0
                  ? "An agent run shows up here after a chat, a schedule, an API call, a function call, an app call, or an MCP call."
                  : "Select an agent to see its runs."
            }
          />
        ) : (
          <Box className="intx-interface-workspace">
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
                            <Text size="sm" truncate>
                              {run.launcher}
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
                    {agentDetail.runs.length === 50 ? (
                      <Text size="xs" c="dimmed" px="xs" py={6}>
                        The latest 50 runs.
                      </Text>
                    ) : null}
                  </Stack>
                </ScrollArea>
              )}
            </Box>
            <Box className={`intx-interface-aside${asideOpen ? "" : " intx-interface-aside--collapsed"}`}>
              <Tabs defaultValue="details" className="intx-interface-tabs">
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
              </Tabs>
            </Box>
          </Box>
        )}
      </Box>
    </IntxShell>
  );
}

function AgentDetails({ agent, runs }: { agent: Detail["agent"]; runs: ActivityRun[] }) {
  const latest = runs[0] ?? null;
  const running = runs.some((run) => run.status === "running");
  const status = running ? "running" : (latest?.status ?? "");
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
  const tools = run.tools === null && run.status === "running" ? [] : run.tools;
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
        <Text size="sm">{run.launcher}</Text>
      </Group>
      <Field label="Started">{absoluteTime(run.createdAt)}</Field>
      <Field label="Finished">{run.finishedAt ? absoluteTime(run.finishedAt) : "Still going"}</Field>
      <Field label="Duration">{durationLabel(run, now)}</Field>
      <Field label="Turns">{turnsLabel(run)}</Field>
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
        <Field label="Output">
          {run.output ? (
            <Code block className="intx-activity-block">
              {run.output}
            </Code>
          ) : (
            <Text size="sm" c="dimmed">
              {run.status === "running" ? "This run is still going." : "The agent returned an empty reply."}
            </Text>
          )}
        </Field>
      )}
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
