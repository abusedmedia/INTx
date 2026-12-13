import { Button, Checkbox, Stack, Text, TextInput } from "@mantine/core";
import { useState } from "react";
import { api, messageOf } from "../api";

const TTL_MIN = 60;
const TTL_MAX = 604_800;

export function ToolCacheFields({
  toolKey,
  enabled,
  ttlSeconds,
  disabled,
  onEnabled,
  onTtl,
}: {
  toolKey: string;
  enabled: boolean;
  ttlSeconds: string;
  disabled: boolean;
  onEnabled: (enabled: boolean) => void;
  onTtl: (ttlSeconds: string) => void;
}) {
  const [purging, setPurging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function clearCache() {
    if (disabled || purging) return;
    setPurging(true);
    setNotice(null);
    setError(null);
    try {
      await api(`/api/admin/tools/${toolKey}/cache/purge`, { method: "POST", body: "{}" });
      setNotice("Cache cleared.");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setPurging(false);
    }
  }

  return (
    <Stack gap="xs">
      <Checkbox
        label="Cache responses"
        description="Reuse a response for the same person and the same input until it expires. That call does not run the tool again."
        checked={enabled}
        disabled={disabled}
        onChange={(event) => {
          setNotice(null);
          onEnabled(event.currentTarget.checked);
        }}
      />
      <TextInput
        label="Cache time (seconds)"
        description={`From ${TTL_MIN} seconds to 7 days. The default is 1 hour.`}
        value={ttlSeconds}
        disabled={disabled || !enabled}
        onChange={(event) => {
          setNotice(null);
          onTtl(event.currentTarget.value);
        }}
        inputMode="numeric"
      />
      <Button variant="default" disabled={disabled} loading={purging} onClick={() => void clearCache()}>
        Clear cache
      </Button>
      {notice ? (
        <Text size="sm" c="dimmed">
          {notice}
        </Text>
      ) : null}
      {error ? (
        <Text size="sm" c="red">
          {error}
        </Text>
      ) : null}
    </Stack>
  );
}

export function readCacheTtl(value: string): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const ttl = Number(value.trim());
  if (ttl < TTL_MIN || ttl > TTL_MAX) return null;
  return ttl;
}
