import { Button, NativeSelect, ScrollArea, Stack, Checkbox, Text, Textarea } from "@mantine/core";
import { useEffect, useState, type ReactNode } from "react";
import { api, messageOf } from "../api";
import { CodeField } from "./CodeField";
import type { ToolPresetView } from "./ToolPresets";
import {
  argsFromRawJson,
  argsFromTestInput,
  defaultTestText,
  prettyTestOutput,
  type TestParameters,
} from "./test-input";

export function ToolTest({
  toolKey,
  pluginKey,
  parameters,
  callName,
  presetName,
  leading,
}: {
  toolKey: string;
  pluginKey?: string | null;
  parameters: TestParameters;
  callName?: string;
  presetName?: string;
  leading?: ReactNode;
}) {
  const names = Object.keys(parameters.properties);
  const [text, setText] = useState<Record<string, string>>(() => defaultTestText(pluginKey, parameters));
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [rawJson, setRawJson] = useState(false);
  const [rawText, setRawText] = useState("{}");
  const [output, setOutput] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    const built = rawJson ? argsFromRawJson(parameters, rawText) : argsFromTestInput(parameters, text, flags);
    if ("error" in built) {
      setError(built.error);
      setOutput(null);
      return;
    }
    setRunning(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = { input: built.args };
      if (callName) payload.name = callName;
      if (presetName) payload.preset = presetName;
      const body = await api<{ output: string }>(`/api/admin/tools/${toolKey}/test`, {
        method: "POST",
        body: JSON.stringify(payload),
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
            <>
              <Checkbox
                label="Raw JSON"
                description="Paste one object. Keys are the parameter names."
                checked={rawJson}
                disabled={running}
                onChange={(event) => setRawJson(event.currentTarget.checked)}
              />
              {rawJson ? (
                <CodeField
                  label="Input"
                  path={`tool-test://${toolKey}/${callName ?? presetName ?? "run"}/input.json`}
                  language="json"
                  value={rawText}
                  readOnly={false}
                  folding
                  lineNumbers="off"
                  minRows={8}
                  maxRows={24}
                  disabled={running}
                  onChange={setRawText}
                />
              ) : null}
              {!rawJson
                ? names.map((name) => {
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
                : null}
            </>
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
              path={`tool-test://${toolKey}/${callName ?? presetName ?? "run"}/output.json`}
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

function parametersFromInputSchema(schema: string): TestParameters {
  try {
    const parsed = JSON.parse(schema) as {
      properties?: Record<string, { type?: string; description?: string; enum?: readonly string[] }>;
      required?: unknown;
    };
    const properties: TestParameters["properties"] = {};
    if (parsed && typeof parsed === "object" && parsed.properties && typeof parsed.properties === "object") {
      for (const [name, prop] of Object.entries(parsed.properties)) {
        properties[name] = {
          type: typeof prop?.type === "string" ? prop.type : "string",
          ...(typeof prop?.description === "string" ? { description: prop.description } : {}),
          ...(Array.isArray(prop?.enum) ? { enum: prop.enum } : {}),
        };
      }
    }
    const required = Array.isArray(parsed?.required)
      ? parsed.required.filter((item): item is string => typeof item === "string" && item in properties)
      : [];
    return { type: "object", properties, required };
  } catch {
    return { type: "object", properties: {}, required: [] };
  }
}

export function PresetToolTest({
  toolKey,
  pluginKey,
  parameters,
}: {
  toolKey: string;
  pluginKey?: string | null;
  parameters: TestParameters;
}) {
  const [presets, setPresets] = useState<ToolPresetView[]>([]);
  const [selectedPreset, setSelectedPreset] = useState("");

  useEffect(() => {
    let cancelled = false;
    setSelectedPreset("");
    api<{ presets: ToolPresetView[] }>(`/api/admin/tools/${toolKey}/presets`)
      .then((body) => {
        if (!cancelled) setPresets(body.presets ?? []);
      })
      .catch(() => {
        if (!cancelled) setPresets([]);
      });
    return () => {
      cancelled = true;
    };
  }, [toolKey]);

  const activePreset = presets.find((item) => item.name === selectedPreset);
  const activeParameters = activePreset ? parametersFromInputSchema(activePreset.inputSchema) : parameters;

  return (
    <ToolTest
      key={`${toolKey}:${selectedPreset}`}
      toolKey={toolKey}
      pluginKey={pluginKey}
      parameters={activeParameters}
      presetName={activePreset ? activePreset.name : undefined}
      leading={
        presets.length > 0 ? (
          <NativeSelect
            label="Target"
            value={selectedPreset}
            data={[
              { value: "", label: "Full tool" },
              ...presets.map((preset) => ({
                value: preset.name,
                label: preset.enabled ? preset.name : `${preset.name} (off)`,
              })),
            ]}
            onChange={(event) => setSelectedPreset(event.currentTarget.value)}
          />
        ) : undefined
      }
    />
  );
}
