import { Loader, NativeSelect, ScrollArea, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";
import { ToolTest } from "./ToolTest";
import type { TestParameters } from "./test-input";

type ListedTool = {
  name: string;
  title: string;
  description: string;
  parameters: TestParameters;
};

type Listed = {
  tools: ListedTool[];
  truncated: boolean;
};

export function McpServerTools({
  toolKey,
  name,
  description,
  reloadKey,
}: {
  toolKey: string;
  name: string;
  description: string;
  reloadKey: string;
}) {
  const listed = useMcpTools(toolKey, reloadKey);
  const hint = listed.error === "Enter the server URL." ? listed.error : null;
  const failure = hint ? null : listed.error;
  return (
    <ScrollArea flex={1} type="auto" offsetScrollbars>
      <Stack gap="md">
        <Text fw={600}>{name}</Text>
        {description ? <Text size="sm">{description}</Text> : null}
        <Stack gap="xs">
          <Text size="sm" fw={500}>
            Tools
          </Text>
          {listed.loading ? <Loader size="sm" /> : null}
          {failure ? (
            <Text size="sm" c="red">
              {failure}
            </Text>
          ) : null}
          {hint ? (
            <Text size="sm" c="dimmed">
              {hint}
            </Text>
          ) : null}
          {!listed.loading && !failure && !hint && listed.tools.length === 0 ? (
            <Text size="sm" c="dimmed">
              This server lists no tools.
            </Text>
          ) : null}
          {listed.tools.map((tool) => (
            <Stack key={tool.name} gap={2}>
              <Text size="sm">
                <Text span fw={600}>
                  {tool.title}
                </Text>
                {tool.title !== tool.name ? (
                  <Text span c="dimmed" ff="monospace">
                    {" "}
                    {tool.name}
                  </Text>
                ) : null}
              </Text>
              {tool.description ? (
                <Text size="xs" c="dimmed">
                  {tool.description}
                </Text>
              ) : null}
              <Payload parameters={tool.parameters} />
            </Stack>
          ))}
          {listed.truncated ? (
            <Text size="sm" c="dimmed">
              Showing the first 40 tools.
            </Text>
          ) : null}
        </Stack>
      </Stack>
    </ScrollArea>
  );
}

export function McpToolTest({ toolKey, reloadKey }: { toolKey: string; reloadKey: string }) {
  const listed = useMcpTools(toolKey, reloadKey);
  const [name, setName] = useState("");
  const hint = listed.error === "Enter the server URL." ? listed.error : null;
  const failure = hint ? null : listed.error;
  if (listed.loading || failure || hint || listed.tools.length === 0) {
    return (
      <ScrollArea type="auto" offsetScrollbars className="intx-aside-settings">
        <Stack gap="md" p="sm">
          {listed.loading ? <Loader size="sm" /> : null}
          {failure ? (
            <Text size="sm" c="red">
              {failure}
            </Text>
          ) : null}
          {hint ? (
            <Text size="sm" c="dimmed">
              {hint}
            </Text>
          ) : null}
          {!listed.loading && !failure && !hint ? (
            <Text size="sm" c="dimmed">
              This server lists no tools.
            </Text>
          ) : null}
        </Stack>
      </ScrollArea>
    );
  }
  const selected = listed.tools.find((tool) => tool.name === name) ?? listed.tools[0];
  if (!selected) return null;
  return (
    <ToolTest
      key={selected.name}
      toolKey={toolKey}
      parameters={selected.parameters}
      callName={selected.name}
      leading={
        <NativeSelect
          label="Tool"
          description={selected.description || "The tool this server listed."}
          value={selected.name}
          data={listed.tools.map((tool) => ({
            value: tool.name,
            label: tool.title !== tool.name ? `${tool.title} (${tool.name})` : tool.name,
          }))}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      }
    />
  );
}

function useMcpTools(toolKey: string, reloadKey: string) {
  const [tools, setTools] = useState<ListedTool[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setTools([]);
    setTruncated(false);
    api<Listed>(`/api/admin/tools/${toolKey}/mcp`)
      .then((body) => {
        if (cancelled) return;
        setTools(body.tools);
        setTruncated(body.truncated);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(messageOf(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [toolKey, reloadKey]);
  return { tools, truncated, loading, error };
}

function Payload({ parameters }: { parameters: TestParameters }) {
  const names = Object.keys(parameters.properties);
  if (names.length === 0) {
    return (
      <Text size="xs" c="dimmed">
        No arguments.
      </Text>
    );
  }
  return (
    <Stack gap={2}>
      {names.map((field) => {
        const property = parameters.properties[field];
        const required = parameters.required.includes(field);
        return (
          <Text key={field} size="xs" c="dimmed">
            <Text span ff="monospace">
              {field}
            </Text>{" "}
            {property?.type}
            {required ? ", required" : ""}
            {property?.description ? `. ${property.description}` : ""}
          </Text>
        );
      })}
    </Stack>
  );
}
