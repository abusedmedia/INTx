import {
  Button,
  Code,
  Collapse,
  Group,
  Paper,
  ScrollArea,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { IconChevronRight } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";

type DatabaseCall = {
  name: string;
  enabled: boolean;
  inputSchema: string;
  outputSchema: string;
  statement: string;
  params: string[];
};

type OwnedColumn = {
  name: string;
  type: string;
};

type OwnedTable = {
  name: string;
  columns: OwnedColumn[];
};

type Draft = DatabaseCall & { paramsText: string; key: string };

type TestState = {
  input: string;
  output: string | null;
  error: string | null;
  running: boolean;
};

const EMPTY_FIELDS = {
  name: "",
  enabled: true,
  inputSchema: "",
  outputSchema: "",
  statement: "",
  params: [] as string[],
  paramsText: "[]",
};

const EMPTY_TEST: TestState = { input: "{}", output: null, error: null, running: false };

function prettyOutput(output: string): string {
  try {
    return JSON.stringify(JSON.parse(output), null, 2);
  } catch {
    return output;
  }
}

const INPUT_PLACEHOLDER = `{
  "type": "object",
  "properties": {
    "city": { "type": "string", "description": "City name" }
  },
  "required": ["city"]
}`;

const OUTPUT_PLACEHOLDER = `{
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "name": { "type": "string" },
      "open": { "type": "boolean" }
    },
    "required": ["name", "open"]
  }
}`;

async function readJson(response: Response): Promise<{
  error?: string;
  database?: DatabaseCall[];
  tables?: OwnedTable[];
  tablesError?: string;
}> {
  return (await response.json().catch(() => ({}))) as {
    error?: string;
    database?: DatabaseCall[];
    tables?: OwnedTable[];
    tablesError?: string;
  };
}

function columnLabel(column: OwnedColumn): string {
  const type = column.type.trim();
  return type ? `${column.name} (${type})` : column.name;
}

function draftFrom(call: DatabaseCall, key: string): Draft {
  const params = call.params ?? [];
  return { ...EMPTY_FIELDS, ...call, params, paramsText: JSON.stringify(params), key };
}

function callLabel(call: Draft): string {
  const name = call.name.trim();
  if (name) return name;
  return "Untitled call";
}

export function AgentDatabase({ agentId, personal = false }: { agentId: string; personal?: boolean }) {
  const [calls, setCalls] = useState<Draft[]>([]);
  const [tables, setTables] = useState<OwnedTable[]>([]);
  const [tablesError, setTablesError] = useState<string | null>(null);
  const [openKeys, setOpenKeys] = useState<Record<string, boolean>>({});
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setOpenKeys({});
    setTests({});
    setTables([]);
    setTablesError(null);
    setError(null);
    fetch(`/api/agents/${agentId}/database`)
      .then(async (response) => {
        const body = await readJson(response);
        if (!response.ok) throw new Error(body.error ?? "The database calls could not be loaded.");
        if (cancelled) return;
        setCalls((body.database ?? []).map((call, index) => draftFrom(call, `${call.name || "call"}:${index}`)));
        setTables(Array.isArray(body.tables) ? body.tables : []);
        setTablesError(typeof body.tablesError === "string" ? body.tablesError : null);
        setReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "The database calls could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  function update(index: number, patch: Partial<Draft>) {
    setCalls((current) => current.map((call, item) => (item === index ? { ...call, ...patch } : call)));
  }

  function toggle(key: string) {
    setOpenKeys((current) => ({ ...current, [key]: !current[key] }));
  }

  function addCall() {
    const key = `new:${Date.now()}`;
    setCalls((current) => [...current, { ...EMPTY_FIELDS, key }]);
    setOpenKeys((current) => ({ ...current, [key]: true }));
  }

  function removeCall(index: number) {
    const key = calls[index]?.key;
    setCalls((current) => current.filter((_, item) => item !== index));
    if (!key) return;
    setOpenKeys((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    setTests((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function testState(key: string): TestState {
    return tests[key] ?? EMPTY_TEST;
  }

  function patchTest(key: string, patch: Partial<TestState>) {
    setTests((current) => ({ ...current, [key]: { ...(current[key] ?? EMPTY_TEST), ...patch } }));
  }

  async function runTest(call: Draft) {
    let params: string[] = [];
    const trimmedParams = call.paramsText.trim();
    if (trimmedParams) {
      try {
        const parsed = JSON.parse(trimmedParams) as unknown;
        if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
          patchTest(call.key, { error: "Values must be a JSON list of names.", output: null });
          return;
        }
        params = parsed;
      } catch {
        patchTest(call.key, { error: "Values must be a JSON list of names.", output: null });
        return;
      }
    }
    let input: Record<string, unknown> = {};
    const trimmedInput = testState(call.key).input.trim() || "{}";
    try {
      const parsed = JSON.parse(trimmedInput) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        patchTest(call.key, { error: "Input must be a JSON object.", output: null });
        return;
      }
      input = parsed as Record<string, unknown>;
    } catch {
      patchTest(call.key, { error: "Input must be a JSON object.", output: null });
      return;
    }
    patchTest(call.key, { running: true, error: null });
    try {
      const body = await api<{ output: string }>(`/api/agents/${agentId}/database/test`, {
        method: "POST",
        body: JSON.stringify({
          name: call.name,
          inputSchema: call.inputSchema,
          outputSchema: call.outputSchema,
          statement: call.statement,
          params,
          input,
        }),
      });
      patchTest(call.key, { running: false, output: prettyOutput(body.output), error: null });
    } catch (err: unknown) {
      patchTest(call.key, { running: false, output: null, error: messageOf(err) });
    }
  }

  async function save() {
    if (saving || !ready) return;
    const database: DatabaseCall[] = [];
    for (const call of calls) {
      let params: string[] = [];
      const trimmedParams = call.paramsText.trim();
      if (trimmedParams) {
        try {
          const parsed = JSON.parse(trimmedParams) as unknown;
          if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
            setError("Values must be a JSON list of names.");
            return;
          }
          params = parsed;
        } catch {
          setError("Values must be a JSON list of names.");
          return;
        }
      }
      database.push({
        name: call.name,
        enabled: call.enabled,
        inputSchema: call.inputSchema,
        outputSchema: call.outputSchema,
        statement: call.statement,
        params,
      });
    }
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/agents/${agentId}/database`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ database }),
      });
      const body = await readJson(response);
      if (body.database) {
        const next = body.database.map((call, index) => draftFrom(call, `${call.name || "call"}:${index}`));
        setCalls(next);
        setOpenKeys((current) => {
          const kept: Record<string, boolean> = {};
          for (const call of next) {
            if (current[call.key]) kept[call.key] = true;
          }
          return kept;
        });
      }
      if (!response.ok) throw new Error(body.error ?? "Could not save the database calls.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save the database calls.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollArea type="auto" offsetScrollbars className="intx-interface-picks">
      <Stack gap="sm" p="md">
        {!ready && !error ? (
          <Text size="sm" c="dimmed">
            Loading the database calls…
          </Text>
        ) : null}
        {ready ? (
          <>
            <Stack gap={6}>
              <Text size="sm" fw={500}>
                Private tables
              </Text>
              {tablesError ? (
                <Text size="sm" c="red">
                  {tablesError}
                </Text>
              ) : tables.length === 0 ? (
                <Text size="sm" c="dimmed">
                  No custom tables yet. Chat can create them, or Confirm on a database proposal.
                </Text>
              ) : (
                <Stack gap={6}>
                  {tables.map((table) => (
                    <Paper key={table.name} px="xs" py={6} radius="md" withBorder bg="var(--mantine-color-gray-0)">
                      <Text size="sm" fw={600} ff="monospace">
                        {table.name}
                      </Text>
                      {table.columns.length === 0 ? (
                        <Text size="xs" c="dimmed">
                          No columns.
                        </Text>
                      ) : (
                        <Text size="xs" c="dimmed" ff="monospace">
                          {table.columns.map(columnLabel).join(", ")}
                        </Text>
                      )}
                    </Paper>
                  ))}
                </Stack>
              )}
            </Stack>
            <Text size="sm" c="dimmed">
              An app or agent that grants a call runs it by name with intx.callAgentDb (or as a tool on another agent). INTx runs that statement
              and returns the output. No model turn runs.
              {personal
                ? " These calls are shared. Each person runs them on their own rows. Tables you add are created empty for them."
                : ""}
            </Text>
            {calls.length === 0 ? (
              <Text size="sm" c="dimmed">
                No database calls yet.
              </Text>
            ) : null}
            <Stack gap={6}>
              {calls.map((call, index) => {
                const open = openKeys[call.key] === true;
                return (
                  <Paper key={call.key} px="xs" py={6} radius="md" withBorder bg="var(--mantine-color-gray-0)">
                    <UnstyledButton onClick={() => toggle(call.key)} aria-expanded={open} w="100%">
                      <Group justify="space-between" wrap="nowrap" gap="xs" w="100%">
                        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                          <Text size="sm" fw={600} truncate style={{ minWidth: 0 }}>
                            {callLabel(call)}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {call.enabled ? "On" : "Off"}
                          </Text>
                        </Group>
                        <IconChevronRight
                          size={14}
                          stroke={1.5}
                          aria-hidden
                          style={{ flexShrink: 0, transform: open ? "rotate(90deg)" : undefined }}
                        />
                      </Group>
                    </UnstyledButton>
                    <Collapse expanded={open}>
                      <Stack gap="xs" pt="xs">
                        <Group justify="space-between" align="flex-end">
                          <TextInput
                            label="Name"
                            description="The page passes this name. Letters, numbers, and underscores."
                            placeholder="list"
                            value={call.name}
                            disabled={saving}
                            onChange={(event) => update(index, { name: event.currentTarget.value })}
                            style={{ flex: 1 }}
                          />
                          <Button variant="subtle" color="red" disabled={saving} onClick={() => removeCall(index)}>
                            Remove
                          </Button>
                        </Group>
                        <Switch
                          label="Enabled"
                          checked={call.enabled}
                          disabled={saving}
                          onChange={(event) => update(index, { enabled: event.currentTarget.checked })}
                        />
                        <Textarea
                          label="Input"
                          description="A JSON object. Each field is text, a number, or yes or no. Leave a field out of required when it can be left out. An empty object means the call takes no input."
                          placeholder={INPUT_PLACEHOLDER}
                          autosize
                          minRows={6}
                          maxRows={16}
                          value={call.inputSchema}
                          disabled={saving}
                          onChange={(event) => update(index, { inputSchema: event.currentTarget.value })}
                          styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                        />
                        <Textarea
                          label="Query"
                          description="One SELECT, or one INSERT, UPDATE, or DELETE that uses RETURNING. Use ? for values."
                          placeholder="SELECT name, open FROM places WHERE city = ?"
                          autosize
                          minRows={3}
                          maxRows={12}
                          value={call.statement}
                          disabled={saving}
                          onChange={(event) => update(index, { statement: event.currentTarget.value })}
                          styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                        />
                        <Textarea
                          label="Values"
                          description="Input field names, in the order of the ? placeholders."
                          placeholder='["city"]'
                          autosize
                          minRows={1}
                          maxRows={4}
                          value={call.paramsText}
                          disabled={saving}
                          onChange={(event) => update(index, { paramsText: event.currentTarget.value })}
                          styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                        />
                        <Textarea
                          label="Output"
                          description="One object returns one row. A list returns every row. Each field is text, a number, or yes or no, and matches a column name."
                          placeholder={OUTPUT_PLACEHOLDER}
                          autosize
                          minRows={8}
                          maxRows={18}
                          value={call.outputSchema}
                          disabled={saving}
                          onChange={(event) => update(index, { outputSchema: event.currentTarget.value })}
                          styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                        />
                        <Stack gap="xs">
                          <Text size="sm" fw={500}>
                            Test
                          </Text>
                          <Textarea
                            label="Input JSON"
                            description="An object matching this call's input. Test runs the fields above, including unsaved changes."
                            placeholder="{}"
                            autosize
                            minRows={3}
                            maxRows={10}
                            value={testState(call.key).input}
                            disabled={saving || testState(call.key).running}
                            onChange={(event) => patchTest(call.key, { input: event.currentTarget.value })}
                            styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                          />
                          <Button
                            loading={testState(call.key).running}
                            disabled={saving}
                            onClick={() => void runTest(call)}
                          >
                            Test
                          </Button>
                          {testState(call.key).error ? (
                            <Text size="sm" c="red">
                              {testState(call.key).error}
                            </Text>
                          ) : null}
                          <Text size="sm" fw={500}>
                            Response
                          </Text>
                          {testState(call.key).output === null ? (
                            <Text size="sm" c="dimmed">
                              Test the call to see the output.
                            </Text>
                          ) : (
                            <Code block fz="xs">
                              {testState(call.key).output}
                            </Code>
                          )}
                        </Stack>
                      </Stack>
                    </Collapse>
                  </Paper>
                );
              })}
            </Stack>
            <Button variant="default" disabled={saving} onClick={addCall}>
              Add call
            </Button>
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
