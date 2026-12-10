import {
  Button,
  Checkbox,
  Collapse,
  Group,
  Paper,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { IconChevronRight } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";
import { CodeField } from "./CodeField";

export type ToolPresetView = {
  name: string;
  enabled: boolean;
  description: string;
  inputSchema: string;
  fixedPayload: string;
};

type Draft = ToolPresetView & { key: string };

const FIXED_PLACEHOLDER = `{
  "operation": "search",
  "query": "from:vendor@example.com {{keywords}}"
}`;

const INPUT_PLACEHOLDER = `{
  "type": "object",
  "properties": {
    "keywords": { "type": "string", "description": "Optional extra search words" }
  }
}`;

function draftFrom(preset: ToolPresetView, key: string): Draft {
  return {
    key,
    name: preset.name,
    enabled: preset.enabled,
    description: preset.description,
    inputSchema: preset.inputSchema,
    fixedPayload: preset.fixedPayload,
  };
}

export function ToolPresets({
  toolKey,
  onSaved,
}: {
  toolKey: string;
  onSaved?: () => void;
}) {
  const [presets, setPresets] = useState<Draft[]>([]);
  const [openKeys, setOpenKeys] = useState<Record<string, boolean>>({});
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setError(null);
    setNote(null);
    api<{ presets: ToolPresetView[] }>(`/api/admin/tools/${toolKey}/presets`)
      .then((body) => {
        if (cancelled) return;
        const rows = (body.presets ?? []).map((preset, index) => draftFrom(preset, `preset-${index}-${preset.name}`));
        setPresets(rows);
        setOpenKeys(rows.length === 1 ? { [rows[0]!.key]: true } : {});
        setReady(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(messageOf(err));
        setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [toolKey]);

  function addPreset() {
    const key = `preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const next: Draft = {
      key,
      name: "",
      enabled: true,
      description: "",
      inputSchema: "{}",
      fixedPayload: "{}",
    };
    setPresets((current) => [...current, next]);
    setOpenKeys((current) => ({ ...current, [key]: true }));
    setNote(null);
  }

  function update(key: string, patch: Partial<ToolPresetView>) {
    setPresets((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
    setNote(null);
  }

  function remove(key: string) {
    setPresets((current) => current.filter((item) => item.key !== key));
    setNote(null);
  }

  async function save() {
    setSaving(true);
    setError(null);
    setNote(null);
    try {
      const payload = presets.map(({ name, enabled, description, inputSchema, fixedPayload }) => ({
        name,
        enabled,
        description,
        inputSchema,
        fixedPayload,
      }));
      const body = await api<{ presets: ToolPresetView[] }>(`/api/admin/tools/${toolKey}/presets`, {
        method: "PUT",
        body: JSON.stringify({ presets: payload }),
      });
      const rows = (body.presets ?? []).map((preset, index) => draftFrom(preset, `preset-${index}-${preset.name}`));
      setPresets(rows);
      setNote("Saved.");
      onSaved?.();
    } catch (err: unknown) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollArea type="auto" offsetScrollbars className="intx-interface-picks">
      <Stack gap="sm" p="sm">
        <Text size="sm" c="dimmed">
          Save pre-configured calls for this tool. Lock arguments in Fixed payload, and use{" "}
          {"{{field}}"} placeholders for inputs declared in Input schema. Agents, apps, and workflows can
          grant individual presets without exposing the full tool.
        </Text>
        <Group justify="space-between">
          <Button size="xs" variant="light" onClick={addPreset} disabled={!ready || saving || presets.length >= 16}>
            Add preset
          </Button>
          <Button size="xs" loading={saving} disabled={!ready} onClick={() => void save()}>
            Save presets
          </Button>
        </Group>
        {error ? (
          <Text size="sm" c="red">
            {error}
          </Text>
        ) : null}
        {note ? (
          <Text size="sm" c="dimmed">
            {note}
          </Text>
        ) : null}
        {!ready ? (
          <Text size="sm" c="dimmed">
            Loading presets…
          </Text>
        ) : presets.length === 0 ? (
          <Text size="sm" c="dimmed">
            No presets yet.
          </Text>
        ) : (
          presets.map((preset) => {
            const open = openKeys[preset.key] === true;
            const title = preset.name.trim() || "Untitled preset";
            return (
              <Paper key={preset.key} withBorder p="xs" radius="sm">
                <Stack gap="xs">
                  <UnstyledButton
                    onClick={() => setOpenKeys((current) => ({ ...current, [preset.key]: !open }))}
                    aria-expanded={open}
                    w="100%"
                  >
                    <Group justify="space-between" wrap="nowrap" gap="xs">
                      <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                        <Text size="sm" fw={600} truncate>
                          {title}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {preset.enabled ? "On" : "Off"}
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
                      <TextInput
                        label="Name"
                        description="Lowercase letters, numbers, and underscores."
                        placeholder="vendor_search"
                        value={preset.name}
                        disabled={saving}
                        onChange={(event) => update(preset.key, { name: event.currentTarget.value })}
                      />
                      <Checkbox
                        label="Enabled"
                        description="Off presets stay hidden from agents, apps, and workflows."
                        checked={preset.enabled}
                        disabled={saving}
                        onChange={(event) => update(preset.key, { enabled: event.currentTarget.checked })}
                      />
                      <TextInput
                        label="Description"
                        description="Tells the model when to call this preset."
                        placeholder="Search emails from vendor@example.com."
                        value={preset.description}
                        disabled={saving}
                        onChange={(event) => update(preset.key, { description: event.currentTarget.value })}
                      />
                      <CodeField
                        label="Fixed payload"
                        description="JSON object of locked arguments. Use {{field}} for values from Input schema."
                        path={`tool-preset://${toolKey}/${preset.key}/fixed.json`}
                        language="json"
                        value={preset.fixedPayload}
                        placeholder={FIXED_PLACEHOLDER}
                        readOnly={saving}
                        minRows={4}
                        maxRows={14}
                        onChange={(value) => update(preset.key, { fixedPayload: value })}
                      />
                      <CodeField
                        label="Input schema"
                        description="Optional JSON object schema of fields the caller may supply (string, number, boolean)."
                        path={`tool-preset://${toolKey}/${preset.key}/input.json`}
                        language="json"
                        value={preset.inputSchema}
                        placeholder={INPUT_PLACEHOLDER}
                        readOnly={saving}
                        minRows={4}
                        maxRows={14}
                        onChange={(value) => update(preset.key, { inputSchema: value })}
                      />
                      <Group justify="flex-end">
                        <Button
                          size="xs"
                          variant="subtle"
                          color="red"
                          disabled={saving}
                          onClick={() => remove(preset.key)}
                        >
                          Remove
                        </Button>
                      </Group>
                    </Stack>
                  </Collapse>
                </Stack>
              </Paper>
            );
          })
        )}
      </Stack>
    </ScrollArea>
  );
}
