import { Button, Group, ScrollArea, Stack, Switch, Text, Textarea } from "@mantine/core";
import { useEffect, useState } from "react";

type DatabaseCall = {
  enabled: boolean;
  inputSchema: string;
  outputSchema: string;
  statement: string;
  params: string[];
};

const EMPTY: DatabaseCall = {
  enabled: false,
  inputSchema: "",
  outputSchema: "",
  statement: "",
  params: [],
};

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

async function readJson(response: Response): Promise<{ error?: string; database?: DatabaseCall }> {
  return (await response.json().catch(() => ({}))) as { error?: string; database?: DatabaseCall };
}

export function AgentDatabase({ agentId }: { agentId: string }) {
  const [call, setCall] = useState<DatabaseCall>(EMPTY);
  const [paramsText, setParamsText] = useState("[]");
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/agents/${agentId}/database`)
      .then(async (response) => {
        const body = await readJson(response);
        if (!response.ok) throw new Error(body.error ?? "The database call could not be loaded.");
        if (cancelled) return;
        const next = { ...EMPTY, ...body.database, params: body.database?.params ?? [] };
        setCall(next);
        setParamsText(JSON.stringify(next.params));
        setReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "The database call could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  async function save() {
    if (saving || !ready) return;
    let params: string[] = [];
    const trimmedParams = paramsText.trim();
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
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/agents/${agentId}/database`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: call.enabled,
          inputSchema: call.inputSchema,
          outputSchema: call.outputSchema,
          statement: call.statement,
          params,
        }),
      });
      const body = await readJson(response);
      if (body.database) {
        const next = { ...EMPTY, ...body.database, params: body.database.params ?? [] };
        setCall(next);
        setParamsText(JSON.stringify(next.params));
      }
      if (!response.ok) throw new Error(body.error ?? "Could not save the database call.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save the database call.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollArea type="auto" offsetScrollbars className="intx-interface-picks">
      <Stack gap="sm" p="md">
        {!ready && !error ? (
          <Text size="sm" c="dimmed">
            Loading the database call…
          </Text>
        ) : null}
        {ready ? (
          <>
            <Switch
              label="Database"
              description="An app with this agent checked can call intx.callAgentDb with the input object. INTx runs this query and returns the output. No model turn runs."
              checked={call.enabled}
              disabled={saving}
              onChange={(event) => {
                const enabled = event.currentTarget.checked;
                setCall((current) => ({ ...current, enabled }));
              }}
            />
            {call.enabled ? (
              <Stack gap="xs" pl="sm">
                <Textarea
                  label="Input"
                  description="A JSON object. Each field is text, a number, or yes or no. Leave a field out of required when it can be left out. An empty object means the call takes no input."
                  placeholder={INPUT_PLACEHOLDER}
                  autosize
                  minRows={6}
                  maxRows={16}
                  value={call.inputSchema}
                  disabled={saving}
                  onChange={(event) => {
                    const inputSchema = event.currentTarget.value;
                    setCall((current) => ({ ...current, inputSchema }));
                  }}
                  styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                />
                <Textarea
                  label="Query"
                  description="One SELECT. Use ? for values."
                  placeholder="SELECT name, open FROM places WHERE city = ?"
                  autosize
                  minRows={3}
                  maxRows={12}
                  value={call.statement}
                  disabled={saving}
                  onChange={(event) => {
                    const statement = event.currentTarget.value;
                    setCall((current) => ({ ...current, statement }));
                  }}
                  styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                />
                <Textarea
                  label="Values"
                  description="Input field names, in the order of the ? placeholders."
                  placeholder='["city"]'
                  autosize
                  minRows={1}
                  maxRows={4}
                  value={paramsText}
                  disabled={saving}
                  onChange={(event) => {
                    const next = event.currentTarget.value;
                    setParamsText(next);
                  }}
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
                  onChange={(event) => {
                    const outputSchema = event.currentTarget.value;
                    setCall((current) => ({ ...current, outputSchema }));
                  }}
                  styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
                />
              </Stack>
            ) : null}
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
