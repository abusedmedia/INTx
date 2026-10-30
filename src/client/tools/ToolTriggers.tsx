import { Alert, Button, Code, Group, Loader, ScrollArea, Stack, Switch, Text, Textarea, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";

type Triggers = {
  scheduleEnabled: boolean;
  scheduleCron: string;
  scheduleInput: string;
  apiEnabled: boolean;
  apiTokenPrefix: string;
  webhookEnabled: boolean;
  webhookUrl: string;
  functionEnabled: boolean;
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
  functionEnabled: false,
  mcpEnabled: false,
};

async function readJson(response: Response): Promise<{
  error?: string;
  apiToken?: string;
  apiTokenPrefix?: string;
  triggers?: Triggers;
}> {
  return (await response.json().catch(() => ({}))) as {
    error?: string;
    apiToken?: string;
    apiTokenPrefix?: string;
    triggers?: Triggers;
  };
}

export function ToolTriggers({ toolKey, mcpServer }: { toolKey: string; mcpServer: boolean }) {
  const [triggers, setTriggers] = useState<Triggers>(EMPTY);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [savedApi, setSavedApi] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/tools/${toolKey}/triggers`)
      .then(async (response) => {
        const body = await readJson(response);
        if (!response.ok) throw new Error(body.error ?? "Tool triggers could not be loaded.");
        if (cancelled || !body.triggers) return;
        setTriggers(body.triggers);
        setSavedApi(body.triggers.apiEnabled);
        setReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Tool triggers could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [toolKey]);

  function patch(next: Partial<Triggers>) {
    setTriggers((current) => ({ ...current, ...next }));
  }

  async function save() {
    if (saving || !ready) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/tools/${toolKey}/triggers`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scheduleEnabled: triggers.scheduleEnabled,
          scheduleCron: triggers.scheduleCron,
          scheduleInput: triggers.scheduleInput,
          apiEnabled: triggers.apiEnabled,
          webhookEnabled: triggers.webhookEnabled,
          webhookUrl: triggers.webhookUrl,
          functionEnabled: triggers.functionEnabled,
          mcpEnabled: triggers.mcpEnabled,
        }),
      });
      const body = await readJson(response);
      if (body.triggers) {
        setTriggers(body.triggers);
        setSavedApi(body.triggers.apiEnabled);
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
    if (rotating || saving) return;
    setRotating(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/tools/${toolKey}/api-token`, { method: "POST" });
      const body = await readJson(response);
      if (!response.ok) throw new Error(body.error ?? "Could not create an API token.");
      if (body.apiToken) setIssuedToken(body.apiToken);
      if (body.apiTokenPrefix) patch({ apiTokenPrefix: body.apiTokenPrefix });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create an API token.");
    } finally {
      setRotating(false);
    }
  }

  return (
    <ScrollArea className="intx-interface-picks" type="auto" offsetScrollbars>
      <Stack gap="sm" p="sm">
        <Text size="sm" c="dimmed">
          Agents and apps that check this tool can call it. Turn on more ways to run it.
        </Text>
        {!ready && !error ? <Loader size="sm" /> : null}
        {ready ? (
          <>
            <Switch
              label="Schedule"
              description={
                mcpServer
                  ? "Runs on a UTC cron. The input names a tool on this server. The server must be enabled."
                  : "Runs on a UTC cron with a JSON object of arguments. The tool must be enabled."
              }
              checked={triggers.scheduleEnabled}
              disabled={saving}
              onChange={(event) => patch({ scheduleEnabled: event.currentTarget.checked })}
            />
            {triggers.scheduleEnabled ? (
              <Stack gap="xs" pl="sm">
                <TextInput
                  label="Cron"
                  description="Five fields, UTC. For example, 0 8 * * 1-5."
                  placeholder="0 8 * * 1-5"
                  value={triggers.scheduleCron}
                  disabled={saving}
                  onChange={(event) => patch({ scheduleCron: event.currentTarget.value })}
                />
                <Textarea
                  label="Input"
                  description={
                    mcpServer
                      ? 'JSON with name and arguments. For example, {"name":"search","arguments":{}}.'
                      : "Optional JSON object. An empty input is sent as {}."
                  }
                  placeholder={mcpServer ? '{"name":"search","arguments":{}}' : "{}"}
                  autosize
                  minRows={2}
                  maxRows={6}
                  value={triggers.scheduleInput}
                  disabled={saving}
                  onChange={(event) => patch({ scheduleInput: event.currentTarget.value })}
                  styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                />
              </Stack>
            ) : null}

            <Switch
              label="API"
              description="A bearer token can call this tool and read the result. The tool must be enabled."
              checked={triggers.apiEnabled}
              disabled={saving}
              onChange={(event) => patch({ apiEnabled: event.currentTarget.checked })}
            />
            {triggers.apiEnabled ? (
              <Stack gap="xs" pl="sm">
                <Text size="sm">
                  <Code>POST /api/tools/{toolKey}/run</Code>
                </Text>
                <Text size="xs" c="dimmed">
                  {mcpServer
                    ? 'Header Authorization: Bearer <token>. Body {"name":"<tool>","arguments":{}}. The response is the tool result.'
                    : "Header Authorization: Bearer <token>. The body is the arguments object. The response is the tool result."}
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
                {savedApi ? (
                  <Group justify="flex-start">
                    <Button variant="default" loading={rotating} disabled={saving} onClick={() => void rotateToken()}>
                      Regenerate token
                    </Button>
                  </Group>
                ) : null}
              </Stack>
            ) : null}

            <Switch
              label="Webhook"
              description="After a schedule, an API call, an agent call, an app call, or an MCP call finishes, INTx POSTs the input and output here."
              checked={triggers.webhookEnabled}
              disabled={saving}
              onChange={(event) => patch({ webhookEnabled: event.currentTarget.checked })}
            />
            {triggers.webhookEnabled ? (
              <TextInput
                label="URL"
                placeholder="https://example.com/hooks/tool"
                value={triggers.webhookUrl}
                disabled={saving}
                onChange={(event) => patch({ webhookUrl: event.currentTarget.value })}
                ml="sm"
              />
            ) : null}

            <Switch
              label="MCP"
              description={
                mcpServer
                  ? "External clients can call the tools this server lists. Off until you turn it on, and the server must also be enabled."
                  : "External clients can call this tool. Off until you turn it on, and the tool must also be enabled."
              }
              checked={triggers.mcpEnabled}
              disabled={saving}
              onChange={(event) => patch({ mcpEnabled: event.currentTarget.checked })}
            />

            <Switch
              label="Function"
              description="Every agent can call this enabled tool, including when that agent has not checked it. An app still calls it only when that app has checked it."
              checked={triggers.functionEnabled}
              disabled={saving}
              onChange={(event) => patch({ functionEnabled: event.currentTarget.checked })}
            />
          </>
        ) : null}
        {error ? (
          <Text size="sm" c="red">
            {error}
          </Text>
        ) : null}
        <Group justify="flex-end">
          <Button loading={saving} disabled={!ready} onClick={() => void save()}>
            Save
          </Button>
        </Group>
      </Stack>
    </ScrollArea>
  );
}
