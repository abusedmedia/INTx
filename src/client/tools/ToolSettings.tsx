import { Button, Group, Modal, ScrollArea, Stack, Checkbox, Text, Textarea, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";
import { downloadExport, exportFileName } from "../transfer/download";
import { CODE_SECRET_PREFIX } from "../../tools/types";
import { MAX_CRAFTED_DESCRIPTION, MAX_CRAFTED_NAME } from "../../worker/tools/crafted-source";
import { SidebarPlacementFields, type SidebarPlacementValue } from "../shell/SidebarPlacement";
import { readCacheTtl, ToolCacheFields } from "./ToolCacheFields";

export function ToolSettings({
  name: savedName,
  description: savedDescription,
  secrets: savedSecrets,
  folder,
  starred,
  folders,
  enabled,
  cacheEnabled: savedCacheEnabled,
  cacheTtlSeconds: savedCacheTtl,
  busy,
  onSave,
  onPlacement,
  onToggleEnabled,
  onDelete,
  toolKey,
}: {
  name: string;
  description: string;
  secrets: string[];
  folder: string;
  starred: boolean;
  folders: readonly string[];
  enabled: boolean;
  cacheEnabled: boolean;
  cacheTtlSeconds: number;
  busy: boolean;
  onSave?: (settings: {
    name: string;
    description: string;
    secrets: string[];
    cacheEnabled: boolean;
    cacheTtlSeconds: number;
  }) => Promise<void>;
  onPlacement?: (placement: SidebarPlacementValue) => Promise<void>;
  onToggleEnabled: (enabled: boolean) => Promise<void>;
  onDelete?: () => Promise<void>;
  toolKey?: string;
}) {
  const [name, setName] = useState(savedName);
  const [description, setDescription] = useState(savedDescription);
  const [secrets, setSecrets] = useState<string[]>(savedSecrets);
  const [cacheEnabled, setCacheEnabled] = useState(savedCacheEnabled);
  const [cacheTtl, setCacheTtl] = useState(String(savedCacheTtl));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedSecretKey = savedSecrets.join("\n");
  useEffect(() => {
    setName(savedName);
    setDescription(savedDescription);
    setSecrets(savedSecretKey ? savedSecretKey.split("\n") : []);
    setCacheEnabled(savedCacheEnabled);
    setCacheTtl(String(savedCacheTtl));
  }, [savedName, savedDescription, savedSecretKey, savedCacheEnabled, savedCacheTtl]);
  const trimmed = name.trim();
  const trimmedDescription = description.trim();
  const nextSecrets = secrets.map((item) => item.trim()).filter(Boolean);
  const parsedTtl = readCacheTtl(cacheTtl);
  const dirty =
    trimmed !== savedName ||
    trimmedDescription !== savedDescription ||
    JSON.stringify(nextSecrets) !== JSON.stringify(savedSecrets) ||
    cacheEnabled !== savedCacheEnabled ||
    (parsedTtl !== null && parsedTtl !== savedCacheTtl);
  const locked = busy || saving || deleting || exporting;

  async function exportBundle() {
    if (!toolKey || locked) return;
    setExporting(true);
    setError(null);
    try {
      await downloadExport(`/api/admin/tools/${toolKey}/export`, exportFileName(savedName));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export.");
    } finally {
      setExporting(false);
    }
  }

  async function save() {
    if (!onSave || locked) return;
    if (trimmed.length < 1) {
      setError("Name the tool.");
      return;
    }
    if (!dirty) return;
    if (cacheEnabled && parsedTtl === null) {
      setError("Set cache time from 60 to 604800 seconds.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({
        name: trimmed,
        description: trimmedDescription,
        secrets: nextSecrets,
        cacheEnabled,
        cacheTtlSeconds: parsedTtl ?? savedCacheTtl,
      });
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
          {toolKey ? <ToolPricing key={toolKey} toolKey={toolKey} disabled={locked} /> : null}
          {toolKey ? (
            <ToolCacheFields
              toolKey={toolKey}
              enabled={cacheEnabled}
              ttlSeconds={cacheTtl}
              disabled={locked}
              onEnabled={setCacheEnabled}
              onTtl={setCacheTtl}
            />
          ) : null}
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
      {toolKey ? (
        <Stack gap="xs" className="intx-aside-footer">
          <Button fullWidth variant="default" loading={exporting} disabled={saving || deleting} onClick={() => void exportBundle()}>
            Export
          </Button>
          {onDelete ? (
            <Button fullWidth color="red" variant="light" disabled={locked} onClick={() => setConfirming(true)}>
              Delete
            </Button>
          ) : null}
        </Stack>
      ) : onDelete ? (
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

function ToolPricing({ toolKey, disabled }: { toolKey: string; disabled: boolean }) {
  const [inputPerMillion, setInputPerMillion] = useState("");
  const [outputPerMillion, setOutputPerMillion] = useState("");
  const [tokensPerCall, setTokensPerCall] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<{ pricing: { inputPerMillion: number | null; outputPerMillion: number | null; tokensPerCall: number } }>(
      `/api/admin/tools/${toolKey}/pricing`,
    )
      .then((body) => {
        setInputPerMillion(body.pricing.inputPerMillion === null ? "" : String(body.pricing.inputPerMillion));
        setOutputPerMillion(body.pricing.outputPerMillion === null ? "" : String(body.pricing.outputPerMillion));
        setTokensPerCall(body.pricing.tokensPerCall ? String(body.pricing.tokensPerCall) : "");
      })
      .catch((err: unknown) => setError(messageOf(err)));
  }, [toolKey]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await api(`/api/admin/tools/${toolKey}/pricing`, {
        method: "PUT",
        body: JSON.stringify({
          inputPerMillion: inputPerMillion.trim() === "" ? null : Number(inputPerMillion.trim()),
          outputPerMillion: outputPerMillion.trim() === "" ? null : Number(outputPerMillion.trim()),
          tokensPerCall: tokensPerCall.trim() === "" ? 0 : Number(tokensPerCall.trim()),
        }),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  const priced =
    inputPerMillion.trim() !== "" && outputPerMillion.trim() !== "" && Number(tokensPerCall || "0") > 0
      ? (Number(tokensPerCall) / 1_000_000) * Number(inputPerMillion)
      : null;

  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>
        Cost
      </Text>
      <Text size="xs" c="dimmed">
        USD per 1M input tokens, USD per 1M output tokens, and tokens counted per call (added to input).
        {priced !== null && Number.isFinite(priced) ? ` About $${priced.toFixed(6)} per call.` : ""}
      </Text>
      <TextInput label="Input $/1M" value={inputPerMillion} disabled={disabled} onChange={(event) => setInputPerMillion(event.currentTarget.value)} />
      <TextInput label="Output $/1M" value={outputPerMillion} disabled={disabled} onChange={(event) => setOutputPerMillion(event.currentTarget.value)} />
      <TextInput label="Tokens per call" value={tokensPerCall} disabled={disabled} onChange={(event) => setTokensPerCall(event.currentTarget.value)} />
      {error ? <Text size="sm" c="red">{error}</Text> : null}
      <Group justify="flex-end">
        <Button variant="default" loading={saving} disabled={disabled} onClick={() => void save()}>
          Save cost
        </Button>
      </Group>
    </Stack>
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
