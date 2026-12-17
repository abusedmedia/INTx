import { Alert, Button, Code, Group, Loader, Stack, Checkbox, Text, TextInput } from "@mantine/core";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AgentTriggerFlags } from "../../agent-triggers";
import { CodeField } from "../tools/CodeField";
import { CronField } from "../triggers/CronField";
import { TriggerSections } from "../triggers/TriggerSections";

type Triggers = {
  scheduleEnabled: boolean;
  scheduleCron: string;
  scheduleInput: string;
  apiEnabled: boolean;
  apiTokenPrefix: string;
  webhookEnabled: boolean;
  webhookUrl: string;
  mcpEnabled: boolean;
};

const EMPTY: Triggers = {
  scheduleEnabled: false,
  scheduleCron: "",
  scheduleInput: "",
  apiEnabled: false,
  apiTokenPrefix: "",
  webhookEnabled: false,
  webhookUrl: "",
  mcpEnabled: false,
};

function triggerFlags(triggers: Triggers): AgentTriggerFlags {
  return {
    scheduleEnabled: triggers.scheduleEnabled,
    apiEnabled: triggers.apiEnabled,
    webhookEnabled: triggers.webhookEnabled,
    mcpEnabled: triggers.mcpEnabled,
  };
}

export function WorkflowTriggers({
  workflowId,
  editing,
  reloadKey = 0,
  onTriggersChange,
}: {
  workflowId: string;
  editing: boolean;
  reloadKey?: number;
  onTriggersChange?: (triggers: AgentTriggerFlags) => void;
}) {
  const [triggers, setTriggers] = useState<Triggers>(EMPTY);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [savedApi, setSavedApi] = useState(false);
  const onTriggersChangeRef = useRef(onTriggersChange);
  onTriggersChangeRef.current = onTriggersChange;

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/workflows/${workflowId}/triggers`)
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as { error?: string; triggers?: Triggers };
        if (!response.ok) throw new Error(body.error ?? "Workflow triggers could not be loaded.");
        if (cancelled || !body.triggers) return;
        setTriggers(body.triggers);
        setSavedApi(body.triggers.apiEnabled);
        onTriggersChangeRef.current?.(triggerFlags(body.triggers));
        setReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Workflow triggers could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [workflowId, reloadKey]);

  function patch(next: Partial<Triggers>) {
    setTriggers((current) => ({ ...current, ...next }));
  }

  async function save() {
    if (saving || !ready || !editing) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/workflows/${workflowId}/triggers`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scheduleEnabled: triggers.scheduleEnabled,
          scheduleCron: triggers.scheduleCron,
          scheduleInput: triggers.scheduleInput,
          apiEnabled: triggers.apiEnabled,
          webhookEnabled: triggers.webhookEnabled,
          webhookUrl: triggers.webhookUrl,
          mcpEnabled: triggers.mcpEnabled,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; apiToken?: string; triggers?: Triggers };
      if (body.triggers) {
        setTriggers(body.triggers);
        setSavedApi(body.triggers.apiEnabled);
        onTriggersChangeRef.current?.(triggerFlags(body.triggers));
      }
      if (body.apiToken) setIssuedToken(body.apiToken);
      if (!response.ok) throw new Error(body.error ?? "Could not save triggers.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save triggers.");
    } finally {
      setSaving(false);
    }
  }

  async function rotateToken() {
    if (rotating || saving || !editing) return;
    setRotating(true);
    setError(null);
    try {
      const response = await fetch(`/api/workflows/${workflowId}/api-token`, { method: "POST" });
      const body = (await response.json().catch(() => ({}))) as { error?: string; apiToken?: string; apiTokenPrefix?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not create an API token.");
      if (body.apiToken) setIssuedToken(body.apiToken);
      if (body.apiTokenPrefix) patch({ apiTokenPrefix: body.apiTokenPrefix });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create an API token.");
    } finally {
      setRotating(false);
    }
  }

  function shown(fields: ReactNode) {
    if (ready) return fields;
    return error ? null : <Loader size="sm" />;
  }
  return (
    <TriggerSections
      resetKey={workflowId}
      hint="Schedule, API, webhook, and MCP start a job. The API returns a job id. Read it until it finishes."
      schedule={shown(
        <>
          <Checkbox
            label="Schedule"
            description="Runs on a UTC cron with a JSON object. The workflow must be enabled."
            checked={triggers.scheduleEnabled}
            disabled={saving || !editing}
            onChange={(event) => patch({ scheduleEnabled: event.currentTarget.checked })}
          />
          {triggers.scheduleEnabled ? (
            <Stack gap="xs">
              <CronField value={triggers.scheduleCron} disabled={saving || !editing} onChange={(scheduleCron) => patch({ scheduleCron })} />
              <CodeField
                label="Input"
                description="Optional JSON object. An empty input is sent as {}."
                placeholder="{}"
                path={`workflow://${workflowId}/schedule-input.json`}
                language="json"
                minRows={2}
                maxRows={6}
                value={triggers.scheduleInput}
                disabled={saving || !editing}
                onChange={(scheduleInput) => patch({ scheduleInput })}
              />
            </Stack>
          ) : null}
        </>,
      )}
      api={shown(
        <>
          <Checkbox
            label="API"
            description="A bearer token starts a job and can read its status."
            checked={triggers.apiEnabled}
            disabled={saving || !editing}
            onChange={(event) => patch({ apiEnabled: event.currentTarget.checked })}
          />
          {triggers.apiEnabled ? (
            <Stack gap="xs">
              <Text size="sm">
                <Code>POST /api/workflows/{workflowId}/run</Code>
              </Text>
              <Text size="xs" c="dimmed">
                Header Authorization: Bearer &lt;token&gt;. The body is the input object. The response is 202 with jobId and status running.
                GET /api/workflows/{workflowId}/runs/&lt;jobId&gt; returns the job.
              </Text>
              {triggers.apiTokenPrefix ? (
                <Text size="sm" c="dimmed">
                  Current token starts with {triggers.apiTokenPrefix}.
                </Text>
              ) : (
                <Text size="sm" c="dimmed">
                  A token is created when you save.
                </Text>
              )}
              {issuedToken ? (
                <Alert color="yellow" title="Copy the API token">
                  <Stack gap="xs">
                    <Text size="sm">Shown once. Regenerate it if you lose it.</Text>
                    <TextInput readOnly value={issuedToken} aria-label="API token" />
                  </Stack>
                </Alert>
              ) : null}
              {savedApi && editing ? (
                <Group justify="flex-start">
                  <Button variant="default" loading={rotating} disabled={saving} onClick={() => void rotateToken()}>
                    Regenerate token
                  </Button>
                </Group>
              ) : null}
            </Stack>
          ) : null}
        </>,
      )}
      webhook={shown(
        <>
          <Checkbox
            label="Webhook"
            description="After a job finishes, INTx POSTs workflowId, jobId, trigger, input, output, status, and error."
            checked={triggers.webhookEnabled}
            disabled={saving || !editing}
            onChange={(event) => patch({ webhookEnabled: event.currentTarget.checked })}
          />
          {triggers.webhookEnabled ? (
            <TextInput
              label="URL"
              placeholder="https://example.com/hooks/workflow"
              value={triggers.webhookUrl}
              disabled={saving || !editing}
              onChange={(event) => patch({ webhookUrl: event.currentTarget.value })}
            />
          ) : null}
        </>,
      )}
      mcp={shown(
        <Checkbox
          label="MCP"
          description="External clients can start this workflow. Off until you turn it on, and the workflow must also be enabled."
          checked={triggers.mcpEnabled}
          disabled={saving || !editing}
          onChange={(event) => patch({ mcpEnabled: event.currentTarget.checked })}
        />,
      )}
      footer={
        error || editing ? (
          <>
            {error ? (
              <Text size="sm" c="red">
                {error}
              </Text>
            ) : null}
            {editing ? (
              <Group justify="flex-end">
                <Button loading={saving} disabled={!ready} onClick={() => void save()}>
                  Save
                </Button>
              </Group>
            ) : null}
          </>
        ) : null
      }
    />
  );
}
