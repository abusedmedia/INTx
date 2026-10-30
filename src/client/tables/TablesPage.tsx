import { Alert, Box, Center, Code, Group, Loader, Paper, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";
import type { AppSection } from "../sections";
import { EmptyBody } from "../shell/EmptyBody";
import { IntxShell, tableRecordNote } from "../shell/IntxShell";

type User = { email: string; name: string };

type TableRecord = {
  id: string;
  kind: "interface" | "agent";
  name: string;
  ownerEmail: string;
  createdAt: string;
  updatedAt: string;
  value: string;
  scope?: "app" | "user" | "";
};

function recordKey(record: { kind: string; id: string }): string {
  return `${record.kind}:${record.id}`;
}

function formatValue(value: string): string {
  try {
    return JSON.stringify(JSON.parse(value) as unknown, null, 2);
  } catch {
    return value;
  }
}

export function TablesPage({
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
  const [records, setRecords] = useState<TableRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  async function onDeleteRecord(kind: "interface" | "agent", id: string) {
    setError(null);
    try {
      await api(`/api/tables/${kind}/${encodeURIComponent(id)}`, { method: "DELETE" });
      const key = `${kind}:${id}`;
      setRecords((current) => current.filter((record) => recordKey(record) !== key));
      setSelectedId((current) => (current === key ? null : current));
    } catch (err) {
      setError(messageOf(err));
    }
  }

  const selected = records.find((record) => recordKey(record) === selectedId) ?? null;

  return (
    <IntxShell
      user={user}
      admin={admin}
      sections={sections}
      section="tables"
      records={records}
      loadingRecords={!loaded}
      selectedInterfaceId={selectedId}
      onSelectRecord={setSelectedId}
      onDeleteRecord={onDeleteRecord}
      editing={editing}
    >
      <Box className={selected ? "intx-page" : "intx-page intx-page--empty"}>
        {error ? (
          <Alert color="red" title="Something went wrong" m="sm">
            {error}
          </Alert>
        ) : null}
        {!loaded ? (
          <Center className="intx-empty-body">
            <Loader size="sm" />
          </Center>
        ) : selected ? (
          <Paper p={{ base: "md", sm: "xl" }} withBorder radius="md" shadow="xs" maw={720}>
            <Stack gap="md">
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Stack gap={2}>
                  <Text fw={600}>{selected.name}</Text>
                  <Text size="xs" c="dimmed">
                    {tableRecordNote(selected)}
                  </Text>
                </Stack>
                <Text size="xs" c="dimmed">
                  {selected.updatedAt}
                </Text>
              </Group>
              <Text c="dimmed" size="sm">
                {selected.scope === "user"
                  ? "One JSON object for this person on this app. The page writes the row. This view is read-only."
                  : selected.kind === "agent"
                    ? "One JSON object for this agent. The agent writes the row. This view is read-only."
                    : "One JSON object for this app. Everyone who can open the app shares the row. This view is read-only."}
              </Text>
              <Stack gap="xs">
                <Text size="sm" fw={500}>
                  Value
                </Text>
                <Code block style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                  {formatValue(selected.value)}
                </Code>
              </Stack>
            </Stack>
          </Paper>
        ) : (
          <EmptyBody
            picture="interface"
            sentence={
              records.length === 0
                ? "An app or an agent stores a row when it writes with the INTx Store tool."
                : "Select a record to read its JSON."
            }
          />
        )}
      </Box>
    </IntxShell>
  );
}
