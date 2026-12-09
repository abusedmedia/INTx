import { Button, Group, Loader, NativeSelect, ScrollArea, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { MCP_CONNECT, MCP_RECONNECT, MCP_TOKEN_REFUSED } from "../../tools/mcp/key";
import { safeBrowserUrl, type McpOauthState } from "../../tools/mcp/oauth";
import { api, messageOf } from "../api";
import { ToolTest } from "./ToolTest";
import type { TestParameters } from "./test-input";

type ListedTool = {
  name: string;
  title: string;
  description: string;
  parameters: TestParameters;
};

type Listed = {
  tools: ListedTool[];
  truncated: boolean;
};

export function McpServerTools({
  toolKey,
  name,
  description,
  reloadKey,
  editing,
}: {
  toolKey: string;
  name: string;
  description: string;
  reloadKey: string;
  editing: boolean;
}) {
  const listed = useMcpTools(toolKey, reloadKey);
  const hint = listed.error === "Enter the server URL." ? listed.error : null;
  const failure = hint ? null : listed.error;
  const signInError = failure === MCP_CONNECT || failure === MCP_RECONNECT;
  return (
    <ScrollArea flex={1} type="auto" offsetScrollbars>
      <Stack gap="md">
        <Text fw={600}>{name}</Text>
        {description ? <Text size="sm">{description}</Text> : null}
        <McpSignIn
          toolKey={toolKey}
          editing={editing}
          oauth={listed.oauth}
          error={failure}
          loading={listed.loading}
          onReload={listed.reload}
        />
        <Stack gap="xs">
          <Text size="sm" fw={500}>
            Tools
          </Text>
          {listed.loading ? <Loader size="sm" /> : null}
          {failure && !signInError ? (
            <Text size="sm" c="red">
              {failure}
            </Text>
          ) : null}
          {hint ? (
            <Text size="sm" c="dimmed">
              {hint}
            </Text>
          ) : null}
          {!listed.loading && !failure && !hint && listed.tools.length === 0 ? (
            <Text size="sm" c="dimmed">
              This server lists no tools.
            </Text>
          ) : null}
          {listed.tools.map((tool) => (
            <Stack key={tool.name} gap={2}>
              <Text size="sm">
                <Text span fw={600}>
                  {tool.title}
                </Text>
                {tool.title !== tool.name ? (
                  <Text span c="dimmed" ff="monospace">
                    {" "}
                    {tool.name}
                  </Text>
                ) : null}
              </Text>
              {tool.description ? (
                <Text size="xs" c="dimmed">
                  {tool.description}
                </Text>
              ) : null}
              <Payload parameters={tool.parameters} />
            </Stack>
          ))}
          {listed.truncated ? (
            <Text size="sm" c="dimmed">
              Showing the first 40 tools.
            </Text>
          ) : null}
        </Stack>
      </Stack>
    </ScrollArea>
  );
}

export function McpToolTest({ toolKey, reloadKey, editing }: { toolKey: string; reloadKey: string; editing: boolean }) {
  const listed = useMcpTools(toolKey, reloadKey);
  const [name, setName] = useState("");
  const hint = listed.error === "Enter the server URL." ? listed.error : null;
  const failure = hint ? null : listed.error;
  const signInError = failure === MCP_CONNECT || failure === MCP_RECONNECT;
  if (listed.loading || failure || hint || listed.tools.length === 0) {
    return (
      <ScrollArea type="auto" offsetScrollbars className="intx-aside-settings">
        <Stack gap="md" p="sm">
          <McpSignIn
            toolKey={toolKey}
            editing={editing}
            oauth={listed.oauth}
            error={failure}
            loading={listed.loading}
            onReload={listed.reload}
          />
          {listed.loading ? <Loader size="sm" /> : null}
          {failure && !signInError ? (
            <Text size="sm" c="red">
              {failure}
            </Text>
          ) : null}
          {hint ? (
            <Text size="sm" c="dimmed">
              {hint}
            </Text>
          ) : null}
          {!listed.loading && !failure && !hint ? (
            <Text size="sm" c="dimmed">
              This server lists no tools.
            </Text>
          ) : null}
        </Stack>
      </ScrollArea>
    );
  }
  const selected = listed.tools.find((tool) => tool.name === name) ?? listed.tools[0];
  if (!selected) return null;
  return (
    <ToolTest
      key={selected.name}
      toolKey={toolKey}
      parameters={selected.parameters}
      callName={selected.name}
      leading={
        <NativeSelect
          label="Tool"
          description={selected.description || "The tool this server listed."}
          value={selected.name}
          data={listed.tools.map((tool) => ({
            value: tool.name,
            label: tool.title !== tool.name ? `${tool.title} (${tool.name})` : tool.name,
          }))}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      }
    />
  );
}

function useMcpTools(toolKey: string, reloadKey: string) {
  const [tools, setTools] = useState<ListedTool[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [oauth, setOauth] = useState<McpOauthState>("off");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setTools([]);
    setTruncated(false);
    setOauth("off");
    fetch(`/api/admin/tools/${toolKey}/mcp`, { headers: { Accept: "application/json" } })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as Partial<Listed> & { error?: string; oauth?: unknown };
        if (cancelled) return;
        setOauth(oauthState(body.oauth));
        if (!response.ok) {
          setError(body.error ?? `Request failed (${response.status})`);
          return;
        }
        setTools(body.tools ?? []);
        setTruncated(body.truncated === true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(messageOf(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [toolKey, reloadKey, attempt]);
  return { tools, truncated, oauth, loading, error, reload: () => setAttempt((current) => current + 1) };
}

function McpSignIn({
  toolKey,
  editing,
  oauth,
  error,
  loading,
  onReload,
}: {
  toolKey: string;
  editing: boolean;
  oauth: McpOauthState;
  error: string | null;
  loading: boolean;
  onReload: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const needs =
    oauth === "required" ||
    error === MCP_CONNECT ||
    error === MCP_RECONNECT ||
    (oauth === "connected" && error === MCP_TOKEN_REFUSED);
  const signedIn = oauth === "connected";
  if (loading || oauth === "bearer" || (!needs && !signedIn)) return null;

  async function connect() {
    setBusy(true);
    setNote(null);
    try {
      const body = await api<{ url: string }>(`/api/connection/${toolKey}`, {
        method: "POST",
        body: JSON.stringify({ returnPath: `/tools?t=${toolKey}` }),
      });
      const url = safeBrowserUrl(body.url);
      if (!url) {
        setNote("The sign-in link could not be opened.");
        return;
      }
      window.location.assign(url);
    } catch (err) {
      setNote(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setNote(null);
    try {
      await api(`/api/connection/${toolKey}`, { method: "DELETE", body: "{}" });
      onReload();
    } catch (err) {
      setNote(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack gap="xs">
      <Text size="sm" c={needs && !editing ? "red" : "dimmed"}>
        {signedIn ? "Signed in with this server." : editing ? "This server uses a sign-in." : "This server needs a sign-in."}
      </Text>
      <Group gap="xs">
        {needs ? (
          <Button size="sm" loading={busy} onClick={() => void connect()}>
            Connect
          </Button>
        ) : null}
        {signedIn ? (
          <Button size="sm" variant="default" loading={busy} onClick={() => void disconnect()}>
            Disconnect
          </Button>
        ) : null}
      </Group>
      {note ? (
        <Text size="sm" c="red">
          {note}
        </Text>
      ) : null}
    </Stack>
  );
}

function oauthState(value: unknown): McpOauthState {
  if (value === "bearer" || value === "connected" || value === "required") return value;
  return "off";
}

function Payload({ parameters }: { parameters: TestParameters }) {
  const names = Object.keys(parameters.properties);
  if (names.length === 0) {
    return (
      <Text size="xs" c="dimmed">
        No arguments.
      </Text>
    );
  }
  return (
    <Stack gap={2}>
      {names.map((field) => {
        const property = parameters.properties[field];
        const required = parameters.required.includes(field);
        return (
          <Text key={field} size="xs" c="dimmed">
            <Text span ff="monospace">
              {field}
            </Text>{" "}
            {property?.type}
            {required ? ", required" : ""}
            {property?.description ? `. ${property.description}` : ""}
          </Text>
        );
      })}
    </Stack>
  );
}
