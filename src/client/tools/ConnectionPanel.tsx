import { Button, Group, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { safeBrowserUrl } from "../../tools/mcp/oauth";
import { api, messageOf } from "../api";

type Status = {
  mode: "shared" | "personal";
  connected: boolean;
  usingSecret?: boolean;
  canConnect: boolean;
  connectedBy?: { name: string; email: string } | null;
  name: string;
};

export function ConnectionPanel({ toolKey }: { toolKey: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  function load() {
    api<Status>(`/api/connection/${toolKey}`)
      .then((body) => {
        setStatus(body);
        setNote(null);
      })
      .catch((err: unknown) => setNote(messageOf(err)));
  }

  useEffect(() => {
    load();
  }, [toolKey]);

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
      load();
    } catch (err) {
      setNote(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const mode = status?.mode === "shared" ? "Shared account." : "Personal account.";
  const state = status?.connected ? "Connected." : status?.usingSecret ? "Using the Worker secret." : "Not connected.";
  const by =
    status?.connected && status.connectedBy
      ? status.mode === "shared"
        ? `Connected by ${status.connectedBy.name || status.connectedBy.email}.`
        : `Connected as ${status.connectedBy.name || status.connectedBy.email}.`
      : null;
  const needTools =
    status && status.mode === "shared" && !status.canConnect && !status.connected
      ? "You need access to Tools to connect this shared account."
      : null;
  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed">
        {status ? `${mode} ${state}` : "Checking the connection."}
      </Text>
      {by ? (
        <Text size="sm" c="dimmed">
          {by}
        </Text>
      ) : null}
      <Group gap="xs">
        {status && !status.connected && status.canConnect ? (
          <Button size="sm" loading={busy} onClick={() => void connect()}>
            Connect
          </Button>
        ) : null}
        {status?.connected && status.canConnect ? (
          <Button size="sm" variant="default" loading={busy} onClick={() => void disconnect()}>
            Disconnect
          </Button>
        ) : null}
      </Group>
      {needTools ? (
        <Text size="sm" c="dimmed">
          {needTools}
        </Text>
      ) : null}
      {note ? (
        <Text size="sm" c="red">
          {note}
        </Text>
      ) : null}
    </Stack>
  );
}
