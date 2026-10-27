import { Button, Code, ScrollArea, Stack, Switch, Text, Textarea, TextInput } from "@mantine/core";
import { useState, type ReactNode } from "react";
import { api, messageOf } from "../api";
import { argsFromTestInput, prettyTestOutput, type TestParameters } from "./test-input";

export function ToolTest({
  toolKey,
  parameters,
  callName,
  leading,
}: {
  toolKey: string;
  parameters: TestParameters;
  callName?: string;
  leading?: ReactNode;
}) {
  const names = Object.keys(parameters.properties);
  const [text, setText] = useState<Record<string, string>>({});
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [output, setOutput] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    const built = argsFromTestInput(parameters, text, flags);
    if ("error" in built) {
      setError(built.error);
      setOutput(null);
      return;
    }
    setRunning(true);
    setError(null);
    try {
      const body = await api<{ output: string }>(`/api/admin/tools/${toolKey}/test`, {
        method: "POST",
        body: JSON.stringify(callName ? { name: callName, input: built.args } : { input: built.args }),
      });
      setOutput(prettyTestOutput(body.output));
    } catch (err) {
      setOutput(null);
      setError(messageOf(err));
    } finally {
      setRunning(false);
    }
  }

  return (
    <ScrollArea type="auto" offsetScrollbars className="intx-aside-settings">
      <Stack gap="md" p="sm">
        {leading}
        {names.length === 0 ? (
          <Text size="sm" c="dimmed">
            This tool takes no arguments.
          </Text>
        ) : (
          names.map((name) => {
            const property = parameters.properties[name];
            const required = parameters.required.includes(name);
            if (property.type === "boolean") {
              return (
                <Switch
                  key={name}
                  label={name}
                  description={property.description}
                  checked={flags[name] === true}
                  disabled={running}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setFlags((current) => ({ ...current, [name]: checked }));
                  }}
                />
              );
            }
            if (property.type === "number") {
              return (
                <TextInput
                  key={name}
                  label={name}
                  description={property.description}
                  withAsterisk={required}
                  value={text[name] ?? ""}
                  disabled={running}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setText((current) => ({ ...current, [name]: value }));
                  }}
                />
              );
            }
            const json = property.type === "array" || property.type === "object";
            return (
              <Textarea
                key={name}
                label={name}
                description={property.description}
                withAsterisk={required}
                placeholder={property.type === "array" ? "[]" : property.type === "object" ? "{}" : undefined}
                value={text[name] ?? ""}
                disabled={running}
                rows={json ? 4 : 8}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setText((current) => ({ ...current, [name]: value }));
                }}
              />
            );
          })
        )}
        {error ? (
          <Text size="sm" c="red">
            {error}
          </Text>
        ) : null}
        <Button loading={running} onClick={() => void run()}>
          Run
        </Button>
        <Stack gap="xs">
          <Text size="sm" fw={500}>
            Output
          </Text>
          {output === null ? (
            <Text size="sm" c="dimmed">
              Run the tool to see the output.
            </Text>
          ) : (
            <Code block className="intx-tool-test-output">
              {output}
            </Code>
          )}
        </Stack>
      </Stack>
    </ScrollArea>
  );
}
