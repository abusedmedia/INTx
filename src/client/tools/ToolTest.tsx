import { Button, NativeSelect, ScrollArea, Stack, Checkbox, Text, Textarea } from "@mantine/core";
import { useState, type ReactNode } from "react";
import { api, messageOf } from "../api";
import { CodeField } from "./CodeField";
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
    <Stack gap={0} className="intx-aside-settings">
      <Stack gap="xs" className="intx-tool-test-bar" p="sm">
        <Button fullWidth loading={running} onClick={() => void run()}>
          Test
        </Button>
        {error ? (
          <Text size="sm" c="red">
            {error}
          </Text>
        ) : null}
      </Stack>
      <ScrollArea type="auto" offsetScrollbars className="intx-interface-picks">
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
                  <Checkbox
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
              if (property.enum && property.enum.length > 0) {
                const choices = property.enum;
                const current = text[name] ?? "";
                const selected = choices.includes(current) ? current : required ? choices[0] : "";
                return (
                  <NativeSelect
                    key={name}
                    label={name}
                    description={property.description}
                    withAsterisk={required}
                    data={required ? [...choices] : ["", ...choices]}
                    value={selected}
                    disabled={running}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setText((currentText) => ({ ...currentText, [name]: value }));
                    }}
                  />
                );
              }
              return (
                <Textarea
                  key={name}
                  label={name}
                  description={property.description}
                  withAsterisk={required}
                  placeholder={property.type === "array" ? "[]" : property.type === "object" ? "{}" : undefined}
                  value={text[name] ?? ""}
                  disabled={running}
                  autosize
                  minRows={1}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setText((current) => ({ ...current, [name]: value }));
                  }}
                />
              );
            })
          )}
          {output === null ? (
            <Stack gap="xs">
              <Text size="sm" fw={500}>
                Output
              </Text>
              <Text size="sm" c="dimmed">
                Test the tool to see the output.
              </Text>
            </Stack>
          ) : (
            <CodeField
              label="Output"
              path={`tool-test://${toolKey}/${callName ?? "run"}/output.json`}
              language={outputLanguage(output)}
              value={output}
              readOnly
              folding
              lineNumbers="off"
              minRows={12}
              maxRows={32}
            />
          )}
        </Stack>
      </ScrollArea>
    </Stack>
  );
}

function outputLanguage(output: string): string {
  const trimmed = output.trim();
  return trimmed.startsWith("{") || trimmed.startsWith("[") ? "json" : "plaintext";
}
