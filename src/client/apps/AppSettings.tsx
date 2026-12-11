import { Button, Code, Group, Modal, ScrollArea, Stack, Checkbox, Text, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { fieldsFromSchema, type ResponseFieldType } from "../../response-model";
import { MAX_INTERFACE_NAME } from "../../worker/apps/app-source";
import { SidebarPlacementFields, type SidebarPlacementValue } from "../shell/SidebarPlacement";
import { downloadExport, exportFileName } from "../transfer/download";

const TYPE_LABEL: Record<ResponseFieldType, string> = {
  string: "Text",
  number: "Number",
  boolean: "Yes or no",
};

export function AppSettings({
  appId,
  name: savedName,
  inputSchema,
  publicHref,
  publicReady,
  editingLocked,
  folder,
  starred,
  archived,
  folders,
  onSave,
  onPlacement,
  onArchived,
  onPublic,
  onEditingLocked,
  onDelete,
}: {
  appId: string;
  name: string;
  inputSchema: string;
  publicHref: string;
  publicReady: boolean;
  editingLocked: boolean;
  folder: string;
  starred: boolean;
  archived: boolean;
  folders: readonly string[];
  onSave: (name: string) => Promise<void>;
  onPlacement: (placement: SidebarPlacementValue) => Promise<void>;
  onArchived: (archived: boolean) => Promise<void>;
  onPublic: (enabled: boolean) => Promise<void>;
  onEditingLocked: (locked: boolean) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [name, setName] = useState(savedName);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setName(savedName);
  }, [savedName]);
  const [deleting, setDeleting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [locking, setLocking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = saving || deleting || publishing || locking || exporting;
  const trimmed = name.trim();
  const fields = fieldsFromSchema(inputSchema);

  async function exportBundle() {
    setExporting(true);
    setError(null);
    try {
      await downloadExport(`/api/apps/${appId}/export`, exportFileName(savedName));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export.");
    } finally {
      setExporting(false);
    }
  }

  async function save() {
    if (busy) return;
    if (trimmed.length < 1) {
      setError("Name the app.");
      return;
    }
    if (trimmed === savedName) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(trimmed);
      setName(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save app settings.");
    } finally {
      setSaving(false);
    }
  }

  async function publish(enabled: boolean) {
    if (busy) return;
    setPublishing(true);
    setError(null);
    setCopied(false);
    try {
      await onPublic(enabled);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update public access.");
    } finally {
      setPublishing(false);
    }
  }

  async function lockEditing(locked: boolean) {
    if (busy) return;
    setLocking(true);
    setError(null);
    try {
      await onEditingLocked(locked);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update editing lock.");
    } finally {
      setLocking(false);
    }
  }

  async function copyLink() {
    if (!publicHref) return;
    try {
      await navigator.clipboard.writeText(publicHref);
      setCopied(true);
    } catch {
      setError("Could not copy the link.");
    }
  }

  async function remove() {
    if (busy) return;
    setDeleting(true);
    setError(null);
    try {
      await onDelete();
      setConfirming(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the app.");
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
            disabled={busy}
            maxLength={MAX_INTERFACE_NAME}
          />
          <SidebarPlacementFields
            value={{ folder, starred }}
            folders={folders}
            disabled={busy}
            onChange={onPlacement}
          />
          <Stack gap={6}>
            <Text size="sm" fw={500}>
              Input
            </Text>
            {fields.length === 0 ? (
              <Text size="sm" c="dimmed">
                No input model yet. Ask Build to add one.
              </Text>
            ) : (
              fields.map((field) => (
                <Text key={field.name} size="sm">
                  <Code>{field.name}</Code> {TYPE_LABEL[field.type]}
                  {field.description ? `. ${field.description}` : ""}
                </Text>
              ))
            )}
          </Stack>
          {error ? (
            <Text size="sm" c="red">
              {error}
            </Text>
          ) : null}
          <Group justify="flex-end">
            <Button
              loading={saving}
              disabled={busy || trimmed.length < 1 || trimmed === savedName}
              onClick={() => void save()}
            >
              Save
            </Button>
          </Group>
          <Checkbox
            label="Archived"
            description="Hides this app in the sidebar until you choose Show archived."
            checked={archived}
            disabled={busy}
            onChange={(event) => void onArchived(event.currentTarget.checked)}
          />
          <Checkbox
            label="Editing locked"
            description="Hides Build, freezes Tools and Agents, and refuses Source saves and MCP edits. Turn this off to edit again."
            checked={editingLocked}
            disabled={busy || !publicReady}
            onChange={(event) => void lockEditing(event.currentTarget.checked)}
          />
          <Checkbox
            label="Public"
            description="Anyone with the link can open this page. The tools and agents it can call run for them. A save that needs the signed-in person does not. Turning this off stops the link."
            checked={publicHref.length > 0}
            disabled={busy || !publicReady}
            onChange={(event) => void publish(event.currentTarget.checked)}
          />
          {publicHref ? (
            <Stack gap={6}>
              <TextInput label="Link" value={publicHref} readOnly />
              <Group justify="flex-end">
                <Button variant="default" disabled={busy} onClick={() => void copyLink()}>
                  {copied ? "Copied" : "Copy"}
                </Button>
              </Group>
            </Stack>
          ) : null}
        </Stack>
      </ScrollArea>
      <Stack gap="xs" className="intx-aside-footer">
        <Button
          fullWidth
          variant="default"
          loading={exporting}
          disabled={saving || deleting || publishing || locking}
          onClick={() => void exportBundle()}
        >
          Export
        </Button>
        <Button fullWidth color="red" variant="light" disabled={busy} onClick={() => setConfirming(true)}>
          Delete
        </Button>
      </Stack>
      <Modal
        opened={confirming}
        onClose={() => {
          if (!deleting) setConfirming(false);
        }}
        title="Delete app"
      >
        <Stack>
          <Text size="sm">Delete {savedName}? Its page and chat are removed.</Text>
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
