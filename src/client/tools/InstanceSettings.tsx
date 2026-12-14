import { Button, Group, Modal, NativeSelect, ScrollArea, Stack, Checkbox, Text, Textarea, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import {
  bridgeIdentity,
  isBridgeDefaultDescription,
  isBridgeDefaultName,
  SEND_EMAIL_NOTICE,
} from "../../tools/bridge/tool";
import { MAX_CRAFTED_DESCRIPTION, MAX_CRAFTED_NAME } from "../../worker/tools/crafted-source";
import { SidebarPlacementFields, type SidebarPlacementValue } from "../shell/SidebarPlacement";
import { downloadExport, exportFileName } from "../transfer/download";
import { readCacheTtl, ToolCacheFields } from "./ToolCacheFields";

export type InstanceField = {
  type: "choice" | "string" | "text" | "secret" | "secrets" | "headers" | "url";
  key: string;
  label: string;
  description: string;
  choices?: string[];
  maxLength?: number;
  optional?: boolean;
  prefix?: string;
  default?: string;
};

export type InstanceHeader = { name: string; value: string };
export type InstanceSecret = { name: string; header: string; scheme: string };
export type InstanceValues = Record<string, string | InstanceHeader[] | InstanceSecret[]>;

export function InstanceSettings({
  name: savedName,
  description: savedDescription,
  pluginName,
  pluginKey,
  fields,
  settings: savedSettings,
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
  pluginName: string | null;
  pluginKey: string | null;
  fields: InstanceField[] | null;
  settings: InstanceValues | null;
  folder: string;
  starred: boolean;
  folders: readonly string[];
  enabled: boolean;
  cacheEnabled: boolean;
  cacheTtlSeconds: number;
  busy: boolean;
  onSave: (settings: {
    name: string;
    description: string;
    settings: InstanceValues;
    cacheEnabled: boolean;
    cacheTtlSeconds: number;
  }) => Promise<void>;
  onPlacement: (placement: SidebarPlacementValue) => Promise<void>;
  onToggleEnabled: (enabled: boolean) => Promise<void>;
  onDelete: () => Promise<void>;
  toolKey: string;
}) {
  const savedJson = JSON.stringify(savedSettings ?? {});
  const fieldsJson = JSON.stringify(fields);
  const [name, setName] = useState(savedName);
  const [description, setDescription] = useState(savedDescription);
  const [values, setValues] = useState<InstanceValues>(() => initialValues(fields, savedSettings));
  const [cacheEnabled, setCacheEnabled] = useState(savedCacheEnabled);
  const [cacheTtl, setCacheTtl] = useState(String(savedCacheTtl));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setName(savedName);
    setDescription(savedDescription);
    setValues(initialValues(JSON.parse(fieldsJson) as InstanceField[] | null, JSON.parse(savedJson) as InstanceValues));
    setCacheEnabled(savedCacheEnabled);
    setCacheTtl(String(savedCacheTtl));
  }, [savedName, savedDescription, savedJson, fieldsJson, savedCacheEnabled, savedCacheTtl]);
  const trimmed = name.trim();
  const trimmedDescription = description.trim();
  const identityDirty = trimmed !== savedName || trimmedDescription !== savedDescription;
  const settingsDirty = JSON.stringify(values) !== JSON.stringify(initialValues(fields, JSON.parse(savedJson) as InstanceValues));
  const parsedTtl = readCacheTtl(cacheTtl);
  const dirty = identityDirty || settingsDirty || cacheEnabled !== savedCacheEnabled || (parsedTtl !== null && parsedTtl !== savedCacheTtl);
  const locked = busy || saving || deleting || exporting;

  async function exportBundle() {
    if (locked) return;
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
    if (locked || !fields) return;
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
        settings: values,
        cacheEnabled,
        cacheTtlSeconds: parsedTtl ?? savedCacheTtl,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save tool settings.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (locked) return;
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
          {fields ? (
            <>
              <Stack gap={2}>
                <Text fw={600}>{savedName}</Text>
                <Text size="sm" c="dimmed">
                  Instance of {pluginName ?? "a tool"}.
                </Text>
              </Stack>
              <TextInput label="Name" value={name} onChange={(event) => setName(event.currentTarget.value)} disabled={locked} maxLength={MAX_CRAFTED_NAME} />
              <Textarea
                label="Description"
                description="Tells a model when to call this tool, and what it returns."
                value={description}
                onChange={(event) => setDescription(event.currentTarget.value)}
                disabled={locked}
                maxLength={MAX_CRAFTED_DESCRIPTION}
                minRows={3}
                autosize
              />
              <SidebarPlacementFields
                value={{ folder, starred }}
                folders={folders}
                disabled={locked}
                onChange={onPlacement}
              />
              {fields.map((field) => (
                <SettingField
                  key={field.key}
                  field={field}
                  value={values[field.key]}
                  disabled={locked}
                  onChange={(value) => {
                    if (field.key === "surface" && typeof value === "string") {
                      const identity = bridgeIdentity(value);
                      if (isBridgeDefaultName(name)) setName(identity.name);
                      if (isBridgeDefaultDescription(description)) setDescription(identity.description);
                    }
                    setValues((current) => ({ ...current, [field.key]: value }));
                  }}
                />
              ))}
              <ToolCacheFields
                toolKey={toolKey}
                enabled={cacheEnabled}
                ttlSeconds={cacheTtl}
                disabled={locked}
                onEnabled={setCacheEnabled}
                onTtl={setCacheTtl}
              />
              {values.surface === "Send Email" ? (
                <Text size="xs" c="dimmed">
                  {SEND_EMAIL_NOTICE}
                </Text>
              ) : null}
              <Group justify="flex-end">
                <Button loading={saving} disabled={locked || trimmed.length < 1 || !dirty} onClick={() => void save()}>
                  Save
                </Button>
              </Group>
              <Checkbox
                label="Enabled"
                description="Offer this instance on this deployment. Save the settings first. An agent then chooses which enabled tools it can call."
                checked={enabled}
                disabled={locked}
                onChange={(event) => void onToggleEnabled(event.currentTarget.checked)}
              />
            </>
          ) : (
            <Text size="sm">This plugin is no longer installed.</Text>
          )}
          {error ? (
            <Text size="sm" c="red">
              {error}
            </Text>
          ) : null}
        </Stack>
      </ScrollArea>
      <Stack gap="xs" className="intx-aside-footer">
        <Button fullWidth variant="default" loading={exporting} disabled={saving || deleting} onClick={() => void exportBundle()}>
          Export
        </Button>
        <Button fullWidth color="red" variant="light" disabled={locked} onClick={() => setConfirming(true)}>
          Delete
        </Button>
      </Stack>
      <Modal
        opened={confirming}
        onClose={() => {
          if (!deleting) setConfirming(false);
        }}
        title="Delete tool"
      >
        <Stack>
          <Text size="sm">
            {pluginKey === "artifacts"
              ? `Delete ${savedName}? This also deletes its repository. Agents will no longer be able to call it.`
              : `Delete ${savedName}? Agents will no longer be able to call it.`}
          </Text>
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

function SettingField({
  field,
  value,
  disabled,
  onChange,
}: {
  field: InstanceField;
  value: string | InstanceHeader[] | InstanceSecret[] | undefined;
  disabled: boolean;
  onChange: (value: string | InstanceHeader[] | InstanceSecret[]) => void;
}) {
  if (field.type === "secrets") {
    const secrets = Array.isArray(value) ? (value as InstanceSecret[]) : [];
    return (
      <Stack gap="xs">
        <Text size="sm" fw={500}>
          {field.label}
        </Text>
        <Text size="xs" c="dimmed">
          {field.description}
        </Text>
        {secrets.map((secret, index) => (
          <Group key={index} align="flex-end" wrap="nowrap">
            <TextInput
              label="Header"
              value={secret.header}
              disabled={disabled}
              style={{ flex: 1 }}
              onChange={(event) => {
                const header = event.currentTarget.value;
                onChange(secrets.map((item, itemIndex) => (itemIndex === index ? { ...item, header } : item)));
              }}
            />
            <TextInput
              label="Scheme"
              value={secret.scheme}
              disabled={disabled}
              style={{ flex: 1 }}
              onChange={(event) => {
                const scheme = event.currentTarget.value;
                onChange(secrets.map((item, itemIndex) => (itemIndex === index ? { ...item, scheme } : item)));
              }}
            />
            <TextInput
              label="Name"
              placeholder={field.prefix}
              value={secret.name}
              disabled={disabled}
              style={{ flex: 1 }}
              onChange={(event) => {
                const name = event.currentTarget.value;
                onChange(secrets.map((item, itemIndex) => (itemIndex === index ? { ...item, name } : item)));
              }}
            />
            <Button
              variant="default"
              disabled={disabled}
              onClick={() => onChange(secrets.filter((_, itemIndex) => itemIndex !== index))}
            >
              Remove
            </Button>
          </Group>
        ))}
        <Button
          variant="default"
          disabled={disabled || secrets.length >= 8}
          onClick={() => onChange([...secrets, { name: "", header: "", scheme: "Bearer" }])}
        >
          Add secret
        </Button>
      </Stack>
    );
  }
  if (field.type === "headers") {
    const headers = Array.isArray(value) ? value.filter((item): item is InstanceHeader => "value" in item) : [];
    return (
      <Stack gap="xs">
        <Text size="sm" fw={500}>
          {field.label}
        </Text>
        <Text size="xs" c="dimmed">
          {field.description}
        </Text>
        {headers.map((header, index) => (
          <Group key={index} align="flex-end" wrap="nowrap">
            <TextInput
              label="Name"
              value={header.name}
              disabled={disabled}
              style={{ flex: 1 }}
              onChange={(event) => onChange(headers.map((item, itemIndex) => (itemIndex === index ? { ...item, name: event.currentTarget.value } : item)))}
            />
            <TextInput
              label="Value"
              value={header.value}
              disabled={disabled}
              style={{ flex: 2 }}
              onChange={(event) => onChange(headers.map((item, itemIndex) => (itemIndex === index ? { ...item, value: event.currentTarget.value } : item)))}
            />
            <Button
              variant="default"
              disabled={disabled}
              onClick={() => onChange(headers.filter((_, itemIndex) => itemIndex !== index))}
            >
              Remove
            </Button>
          </Group>
        ))}
        <Button variant="default" disabled={disabled || headers.length >= 8} onClick={() => onChange([...headers, { name: "", value: "" }])}>
          Add header
        </Button>
      </Stack>
    );
  }
  if (field.type === "choice") {
    return (
      <NativeSelect
        label={field.label}
        description={field.description}
        value={typeof value === "string" ? value : field.choices?.[0] ?? ""}
        data={field.choices ?? []}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    );
  }
  if (field.type === "text") {
    return (
      <Textarea
        label={field.label}
        description={field.description}
        value={typeof value === "string" ? value : ""}
        disabled={disabled}
        maxLength={field.maxLength}
        minRows={3}
        autosize
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    );
  }
  return (
    <TextInput
      label={field.label}
      description={field.description}
      placeholder={field.prefix}
      value={typeof value === "string" ? value : ""}
      disabled={disabled || field.key === "repoName"}
      maxLength={field.type === "url" ? 2000 : field.maxLength}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  );
}

function initialValues(fields: InstanceField[] | null, saved: InstanceValues | null): InstanceValues {
  const values: InstanceValues = {};
  for (const field of fields ?? []) {
    const current = saved?.[field.key];
    if (field.type === "headers") {
      values[field.key] = Array.isArray(current)
        ? current.filter(headerRow).map((header) => ({ name: header.name, value: header.value }))
        : [];
    } else if (field.type === "secrets") {
      values[field.key] = Array.isArray(current)
        ? current.filter(secretRow).map((secret) => ({ name: secret.name, header: secret.header, scheme: secret.scheme }))
        : [];
    } else if (typeof current === "string") {
      values[field.key] = current;
    } else if (field.type === "choice") {
      values[field.key] = field.choices?.[0] ?? "";
    } else {
      values[field.key] = field.default ?? "";
    }
  }
  return values;
}

function headerRow(value: string | InstanceHeader | InstanceSecret): value is InstanceHeader {
  return typeof value === "object" && "value" in value;
}

function secretRow(value: string | InstanceHeader | InstanceSecret): value is InstanceSecret {
  return typeof value === "object" && "header" in value;
}
