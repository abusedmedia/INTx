import { Button, Stack, Text } from "@mantine/core";
import { useState } from "react";
import { safeBrowserUrl } from "../../tools/mcp/oauth";
import { api, messageOf } from "../../client/api";
import type { ConnectModel } from "./model";

export function ConnectWidget({ model }: { model: ConnectModel }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function connect() {
    setBusy(true);
    setNote(null);
    try {
      const params = new URLSearchParams(window.location.search);
      const body = await api<{ url: string }>(`/api/connection/${model.toolKey}`, {
        method: "POST",
        body: JSON.stringify({
          appId: params.get("i") ?? "",
          agentId: params.get("a") ?? "",
          returnPath: `${window.location.pathname}${window.location.search}`,
        }),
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

  return (
    <Stack gap={6}>
      <Button size="sm" loading={busy} onClick={() => void connect()} w="fit-content">
        {model.label}
      </Button>
      {note ? (
        <Text size="xs" c="red">
          {note}
        </Text>
      ) : null}
    </Stack>
  );
}
