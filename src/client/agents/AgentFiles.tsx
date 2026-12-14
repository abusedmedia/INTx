import {
  Button,
  Code,
  Collapse,
  Group,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Checkbox,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { IconChevronRight } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";
import { CodeField } from "../tools/CodeField";

type FileOperation = "listTree" | "readFile" | "writeFile" | "search";

type FileCall = {
  name: string;
  enabled: boolean;
  operation: FileOperation;
  inputSchema: string;
  outputSchema: string;
  literals: Record<string, string>;
  params: Record<string, string>;
};

type Draft = Omit<FileCall, "literals" | "params"> & {
  literalsText: string;
  paramsText: string;
  key: string;
};

type TestState = {
  input: string;
  output: string | null;
  error: string | null;
  running: boolean;
};

const OPERATIONS: { value: FileOperation; label: string }[] = [
  { value: "listTree", label: "List" },
  { value: "readFile", label: "Read" },
  { value: "writeFile", label: "Write" },
  { value: "search", label: "Search" },
];

const EMPTY_FIELDS = {
  name: "",
  enabled: true,
  operation: "readFile" as FileOperation,
  inputSchema: "",
  outputSchema: "",
  literalsText: "{}",
  paramsText: "{}",
};

const EMPTY_TEST: TestState = { input: "{}", output: null, error: null, running: false };

const INPUT_PLACEHOLDER = `{
  "type": "object",
  "properties": {
    "notePath": { "type": "string", "description": "Path of the note" }
  },
  "required": ["notePath"]
}`;

const OUTPUT_PLACEHOLDER = `{
  "type": "object",
  "properties": {
    "path": { "type": "string" },
    "content": { "type": "string" }
  },
  "required": ["path", "content"]
}`;

function prettyOutput(output: string): string {
  try {
    return JSON.stringify(JSON.parse(output), null, 2);
  } catch {
    return output;
  }
}

function isOperation(value: string): value is FileOperation {
  return OPERATIONS.some((item) => item.value === value);
}

function stringMap(text: string): { map: Record<string, string> } | { error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { map: {} };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { error: "Literals and params must be JSON objects of text." };
    }
    const map: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value !== "string") return { error: "Literals and params must be JSON objects of text." };
      map[key] = value;
    }
    return { map };
  } catch {
    return { error: "Literals and params must be JSON objects of text." };
  }
}

function draftFrom(call: FileCall, key: string): Draft {
  return {
    name: call.name,
    enabled: call.enabled,
    operation: isOperation(call.operation) ? call.operation : "readFile",
    inputSchema: call.inputSchema,
    outputSchema: call.outputSchema,
    literalsText: JSON.stringify(call.literals ?? {}, null, 2),
    paramsText: JSON.stringify(call.params ?? {}, null, 2),
    key,
  };
}

function callLabel(call: Draft): string {
  const name = call.name.trim();
  if (name) return name;
  return "Untitled call";
}

export function AgentFiles({ agentId, personal = false }: { agentId: string; personal?: boolean }) {
  const [calls, setCalls] = useState<Draft[]>([]);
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
    setError(null);
    fetch(`/api/agents/${agentId}/files`)
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as { error?: string; files?: FileCall[] };
        if (!response.ok) throw new Error(body.error ?? "The file calls could not be loaded.");
        if (cancelled) return;
        setCalls((body.files ?? []).map((call, index) => draftFrom(call, `${call.name || "call"}:${index}`)));
        setReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "The file calls could not be loaded.");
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

  function mapsOf(call: Draft): { literals: Record<string, string>; params: Record<string, string> } | { error: string } {
    const literals = stringMap(call.literalsText);
    if ("error" in literals) return literals;
    const params = stringMap(call.paramsText);
    if ("error" in params) return params;
    return { literals: literals.map, params: params.map };
  }

  async function runTest(call: Draft) {
    const maps = mapsOf(call);
    if ("error" in maps) {
      patchTest(call.key, { error: maps.error, output: null });
      return;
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
      const body = await api<{ output: string }>(`/api/agents/${agentId}/files/run`, {
        method: "POST",
        body: JSON.stringify({
          name: call.name,
          operation: call.operation,
          inputSchema: call.inputSchema,
          outputSchema: call.outputSchema,
          literals: maps.literals,
          params: maps.params,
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
    const files: FileCall[] = [];
    for (const call of calls) {
      const maps = mapsOf(call);
      if ("error" in maps) {
        setError(maps.error);
        return;
      }
      files.push({
        name: call.name,
        enabled: call.enabled,
        operation: call.operation,
        inputSchema: call.inputSchema,
        outputSchema: call.outputSchema,
        literals: maps.literals,
        params: maps.params,
      });
    }
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/agents/${agentId}/files`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; files?: FileCall[] };
      if (body.files) {
        const next = body.files.map((call, index) => draftFrom(call, `${call.name || "call"}:${index}`));
        setCalls(next);
        setOpenKeys((current) => {
          const kept: Record<string, boolean> = {};
          for (const call of next) {
            if (current[call.key]) kept[call.key] = true;
          }
          return kept;
        });
      }
      if (!response.ok) throw new Error(body.error ?? "Could not save the file calls.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save the file calls.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollArea type="auto" offsetScrollbars className="intx-interface-picks">
      <Stack gap="sm" p="md">
        {!ready && !error ? (
          <Text size="sm" c="dimmed">
            Loading the file calls…
          </Text>
        ) : null}
        {ready ? (
          <>
            <Text size="sm" c="dimmed">
              An app or agent that grants a call runs it by name with intx.callAgentFiles (or as a tool on another agent). INTx runs that
              operation and returns the output. No model turn runs.
              {personal
                ? " These calls are shared. Each person runs them on their own empty repository."
                : " These calls use this agent's shared repository."}
            </Text>
            <Text size="xs" c="dimmed">
              List returns entries with path, name, and type. Read returns path and content. Write returns path. Search returns matches with
              path and name. Paste an output schema that matches that shape.
            </Text>
            {calls.length === 0 ? (
              <Text size="sm" c="dimmed">
                No file calls yet.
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
                    <Collapse expanded={open} keepMounted={false}>
                      <Stack gap="xs" pt="xs">
                        <Group justify="space-between" align="flex-end">
                          <TextInput
                            label="Name"
                            description="The page passes this name. Letters, numbers, and underscores."
                            placeholder="read_note"
                            value={call.name}
                            disabled={saving}
                            onChange={(event) => update(index, { name: event.currentTarget.value })}
                            style={{ flex: 1 }}
                          />
                          <Button variant="subtle" color="red" disabled={saving} onClick={() => removeCall(index)}>
                            Remove
                          </Button>
                        </Group>
                        <Select
                          label="Operation"
                          data={OPERATIONS}
                          value={call.operation}
                          disabled={saving}
                          allowDeselect={false}
                          onChange={(value) => {
                            if (value && isOperation(value)) update(index, { operation: value });
                          }}
                        />
                        <Checkbox
                          label="Enabled"
                          checked={call.enabled}
                          disabled={saving}
                          onChange={(event) => update(index, { enabled: event.currentTarget.checked })}
                        />
                        <CodeField
                          label="Input"
                          description="A JSON object. Each field is text, a number, or yes or no. An empty object means the call takes no input."
                          placeholder={INPUT_PLACEHOLDER}
                          path={`agent-files://${agentId}/${call.key}/input.json`}
                          language="json"
                          lineNumbers="off"
                          minRows={4}
                          value={call.inputSchema}
                          disabled={saving}
                          onChange={(inputSchema) => update(index, { inputSchema })}
                        />
                        <CodeField
                          label="Literals"
                          description="Fixed arguments. A key here cannot also be a param. listTree uses path and ref. readFile uses path and ref. writeFile uses path, content, and message. search uses query and path."
                          placeholder='{"path":"notes/a.md"}'
                          path={`agent-files://${agentId}/${call.key}/literals.json`}
                          language="json"
                          lineNumbers="off"
                          minRows={3}
                          value={call.literalsText}
                          disabled={saving}
                          onChange={(literalsText) => update(index, { literalsText })}
                        />
                        <CodeField
                          label="Params"
                          description='Maps an operation argument to an input field. Example: {"path":"notePath"}.'
                          placeholder='{"path":"notePath"}'
                          path={`agent-files://${agentId}/${call.key}/params.json`}
                          language="json"
                          lineNumbers="off"
                          minRows={3}
                          value={call.paramsText}
                          disabled={saving}
                          onChange={(paramsText) => update(index, { paramsText })}
                        />
                        <CodeField
                          label="Output"
                          description="One object or a list. List entries are objects with path, name, and type. Read is path and content. Write is path. Search matches are path and name."
                          placeholder={OUTPUT_PLACEHOLDER}
                          path={`agent-files://${agentId}/${call.key}/output.json`}
                          language="json"
                          lineNumbers="off"
                          minRows={4}
                          value={call.outputSchema}
                          disabled={saving}
                          onChange={(outputSchema) => update(index, { outputSchema })}
                        />
                        <Stack gap="xs">
                          <Text size="sm" fw={500}>
                            Test
                          </Text>
                          <CodeField
                            label="Input JSON"
                            description="An object matching this call's input. Test runs the fields above, including unsaved changes."
                            placeholder="{}"
                            path={`agent-files://${agentId}/${call.key}/test-input.json`}
                            language="json"
                            lineNumbers="off"
                            minRows={4}
                            value={testState(call.key).input}
                            disabled={saving || testState(call.key).running}
                            onChange={(input) => patchTest(call.key, { input })}
                          />
                          <Button loading={testState(call.key).running} disabled={saving} onClick={() => void runTest(call)}>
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
