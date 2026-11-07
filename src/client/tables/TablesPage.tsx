import { Alert, Button, Center, Code, Group, Loader, NavLink, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";

type TableRecord = {
  id: string;
  kind: "app";
  name: string;
  ownerEmail: string;
  createdAt: string;
  updatedAt: string;
  value: string;
  scope?: "app" | "user";
};

function recordKey(record: { kind: string; id: string }): string {
  return `${record.kind}:${record.id}`;
}

function recordNote(record: { ownerEmail: string; scope?: string }): string {
  if (record.scope === "user") return record.ownerEmail ? `User · ${record.ownerEmail}` : "User";
  return record.ownerEmail ? `App · ${record.ownerEmail}` : "App · Built in";
}

function formatValue(value: string): string {
  try {
    return JSON.stringify(JSON.parse(value) as unknown, null, 2);
  } catch {
    return value;
  }
}

export function TablesPanel({ editing }: { editing: boolean }) {
  const [records, setRecords] = useState<TableRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    api<{ records: TableRecord[] }>("/api/tables")
      .then((body) => setRecords(body.records))
      .catch((err: unknown) => setError(messageOf(err)))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (!loaded) return;
    setSelectedId((current) => {
      if (current && records.some((record) => recordKey(record) === current)) return current;
      return records.length === 1 ? recordKey(records[0]) : null;
    });
  }, [loaded, records]);

  async function onDelete(record: TableRecord) {
    setError(null);
    setDeleting(true);
    try {
      await api(`/api/tables/${record.kind}/${encodeURIComponent(record.id)}`, { method: "DELETE" });
      const key = recordKey(record);
      setRecords((current) => current.filter((item) => recordKey(item) !== key));
      setSelectedId((current) => (current === key ? null : current));
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setDeleting(false);
    }
  }

  const selected = records.find((record) => recordKey(record) === selectedId) ?? null;

  if (!loaded) {
    return (
      <Center py="xl">
        <Loader size="sm" />
      </Center>
    );
  }

  return (
    <Stack gap="md">
      <Text c="dimmed" size="sm">
        JSON stored by apps with the INTx Store tool. An agent's own database is not listed here.
      </Text>
      {error ? (
        <Alert color="red" title="Something went wrong">
          {error}
        </Alert>
      ) : null}
      {records.length === 0 ? (
        <Text c="dimmed" size="sm">
          An app stores a row when it writes with the INTx Store tool.
        </Text>
      ) : (
        <Stack gap={4}>
          {records.map((record) => (
            <NavLink
              key={recordKey(record)}
              label={record.name}
              description={recordNote(record)}
              active={recordKey(record) === selectedId}
              onClick={() => setSelectedId(recordKey(record))}
            />
          ))}
        </Stack>
      )}
      {selected ? (
        <Stack gap="sm">
          <Group justify="space-between" align="flex-start" wrap="nowrap">
            <Stack gap={2}>
              <Text fw={600}>{selected.name}</Text>
              <Text size="xs" c="dimmed">
                {recordNote(selected)}
              </Text>
            </Stack>
            <Text size="xs" c="dimmed">
              {selected.updatedAt}
            </Text>
          </Group>
          <Text c="dimmed" size="sm">
            {selected.scope === "user"
              ? "One JSON object for this person on this app. The page writes the row."
              : "One JSON object for this app. Everyone who can open the app shares the row."}
          </Text>
          <Code block style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
            {formatValue(selected.value)}
          </Code>
          {editing ? (
            <Group justify="flex-end">
              <Button color="red" variant="light" loading={deleting} onClick={() => void onDelete(selected)}>
                Delete record
              </Button>
            </Group>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  );
}
