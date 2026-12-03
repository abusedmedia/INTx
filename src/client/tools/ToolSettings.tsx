import { Button, Group, Modal, ScrollArea, Stack, Checkbox, Text, Textarea, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { CODE_SECRET_PREFIX } from "../../tools/types";
import { MAX_CRAFTED_DESCRIPTION, MAX_CRAFTED_NAME } from "../../worker/tools/crafted-source";
import { SidebarPlacementFields, type SidebarPlacementValue } from "../shell/SidebarPlacement";

export function ToolSettings({
  name: savedName,
  description: savedDescription,
  secrets: savedSecrets,
  folder,
  starred,
  folders,
  enabled,
  busy,
  onSave,
  onPlacement,
  onToggleEnabled,
  onDelete,
}: {
  name: string;
  description: string;
  secrets: string[];
  folder: string;
  starred: boolean;
  folders: readonly string[];
  enabled: boolean;
  busy: boolean;
  onSave?: (settings: { name: string; description: string; secrets: string[] }) => Promise<void>;
  onPlacement?: (placement: SidebarPlacementValue) => Promise<void>;
  onToggleEnabled: (enabled: boolean) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const [name, setName] = useState(savedName);
  const [description, setDescription] = useState(savedDescription);
  const [secrets, setSecrets] = useState<string[]>(savedSecrets);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedSecretKey = savedSecrets.join("\n");
  useEffect(() => {
    setName(savedName);
    setDescription(savedDescription);
    setSecrets(savedSecretKey ? savedSecretKey.split("\n") : []);
  }, [savedName, savedDescription, savedSecretKey]);
  const trimmed = name.trim();
  const trimmedDescription = description.trim();
  const nextSecrets = secrets.map((item) => item.trim()).filter(Boolean);
  const dirty =
    trimmed !== savedName ||
    trimmedDescription !== savedDescription ||
    JSON.stringify(nextSecrets) !== JSON.stringify(savedSecrets);
  const locked = busy || saving || deleting;

  async function save() {
    if (!onSave || locked) return;
    if (trimmed.length < 1) {
      setError("Name the tool.");
      return;
    }
    if (!dirty) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({ name: trimmed, description: trimmedDescription, secrets: nextSecrets });
      setName(trimmed);
      setDescription(trimmedDescription);
      setSecrets(nextSecrets);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save tool settings.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!onDelete || locked) return;
    setDeleting(true);
    setError(null);
    try {
      await onDelete();
      setConfirming(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the tool.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Stack gap={0} className="intx-aside-settings">
      <ScrollArea className="intx-interface-picks" type="auto" offsetScrollbars>
        <Stack gap="md" p="sm">
          <TextInput
            label="Name"
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            disabled={locked}
            maxLength={MAX_CRAFTED_NAME}
          />
          <Textarea
            label="Description"
            description="Tells a model when to call this tool, and what it returns."
            placeholder="Adds two numbers. Use when the person asks for a sum."
            value={description}
            onChange={(event) => setDescription(event.currentTarget.value)}
            disabled={locked}
            maxLength={MAX_CRAFTED_DESCRIPTION}
            minRows={3}
            autosize
          />
          {onPlacement ? (
            <SidebarPlacementFields
              value={{ folder, starred }}
              folders={folders}
              disabled={locked}
              onChange={onPlacement}
            />
          ) : null}
          <SecretNameList names={secrets} disabled={locked} onChange={setSecrets} />
          <Group justify="flex-end">
            <Button loading={saving} disabled={locked || trimmed.length < 1 || !dirty} onClick={() => void save()}>
              Save
            </Button>
          </Group>
          <Checkbox
            label="Enabled"
            description="Offer this tool on this deployment. An agent then chooses which enabled tools it can call."
            checked={enabled}
            disabled={locked}
            onChange={(event) => void onToggleEnabled(event.currentTarget.checked)}
          />
          {error ? (
            <Text size="sm" c="red">
              {error}
            </Text>
          ) : null}
        </Stack>
      </ScrollArea>
      {onDelete ? (
        <div className="intx-aside-footer">
          <Button fullWidth color="red" variant="light" disabled={locked} onClick={() => setConfirming(true)}>
            Delete
          </Button>
        </div>
      ) : null}
      <Modal
        opened={confirming}
        onClose={() => {
          if (!deleting) setConfirming(false);
        }}
        title="Delete tool"
      >
        <Stack>
          <Text size="sm">Delete {savedName}? Agents will no longer be able to call it.</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirming(false)} disabled={deleting}>
              Cancel
            </Button>
            <Button color="red" loading={deleting} onClick={() => void remove()}>
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

export function PrivateToolSettings({ name, description }: { name: string; description: string }) {
  return (
    <ScrollArea type="auto" offsetScrollbars className="intx-aside-settings">
      <Stack gap="md" p="sm">
        <Text fw={600}>{name}</Text>
        {description ? <Text size="sm">{description}</Text> : null}
        <Text size="sm" c="dimmed">
          This tool is part of INTx.
        </Text>
      </Stack>
    </ScrollArea>
  );
}

function SecretNameList({
  names,
  disabled,
  onChange,
}: {
  names: string[];
  disabled: boolean;
  onChange: (names: string[]) => void;
}) {
  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>
        Secrets
      </Text>
      <Text size="xs" c="dimmed">
        Worker secret names. Each starts with {CODE_SECRET_PREFIX}. The value stays on the Worker, and run receives it as secrets.
      </Text>
      {names.map((name, index) => (
        <Group key={index} align="flex-end" wrap="nowrap">
          <TextInput
            label="Name"
            placeholder={CODE_SECRET_PREFIX}
            value={name}
            disabled={disabled}
            style={{ flex: 1 }}
            onChange={(event) => onChange(names.map((item, itemIndex) => (itemIndex === index ? event.currentTarget.value : item)))}
          />
          <Button variant="default" disabled={disabled} onClick={() => onChange(names.filter((_, itemIndex) => itemIndex !== index))}>
            Remove
          </Button>
        </Group>
      ))}
      <Button variant="default" disabled={disabled || names.length >= 8} onClick={() => onChange([...names, ""])}>
        Add secret
      </Button>
    </Stack>
  );
}
