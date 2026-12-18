import { Alert, Button, FileButton, Group, Modal, Stack, Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";
import { openImported } from "./download";

type Imported = {
  kind: "app" | "agent" | "workflow" | "tool" | "provider" | "model-catalog";
  id: string;
  name: string;
  ref: string;
};

type Preview = {
  primary: Imported;
  created: Imported[];
  warnings: string[];
};

export function ImportModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const [bundle, setBundle] = useState<unknown>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (opened) return;
    setBundle(null);
    setPreview(null);
    setError(null);
    setBusy(false);
  }, [opened]);

  async function readFile(file: File | null) {
    if (!file) return;
    setBusy(true);
    setError(null);
    setPreview(null);
    setBundle(null);
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const body = await api<Preview>("/api/import", {
        method: "POST",
        body: JSON.stringify({ bundle: parsed, dryRun: true }),
      });
      setBundle(parsed);
      setPreview(body);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!bundle) return;
    setBusy(true);
    setError(null);
    try {
      const body = await api<Preview>("/api/import", {
        method: "POST",
        body: JSON.stringify({ bundle, dryRun: false }),
      });
      openImported(body.primary.kind, body.primary.id);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title="Import" closeOnClickOutside={!busy}>
      <Stack>
        <Text size="sm">
          Choose an export file. Import creates new items you own. Agent, app, and workflow exports match tools by name on
          this deployment. A tool export creates a new tool. A custom provider export creates a new provider and its
          models. A built-in provider export replaces that provider's model list. A model catalog file
          (`intx.model-catalog`) replaces the suggestion list in Models.
        </Text>
        <FileButton accept=".json,application/json" onChange={(file) => void readFile(file)} disabled={busy}>
          {(props) => (
            <Button {...props} variant="default" loading={busy && !preview}>
              Choose file
            </Button>
          )}
        </FileButton>
        {preview ? (
          <Stack gap={4}>
            <Text size="sm" fw={600}>
              {preview.primary.name}
            </Text>
            {preview.created
              .filter((item) => item.ref !== preview.primary.ref)
              .map((item) => (
                <Text key={item.ref} size="sm" c="dimmed">
                  {item.kind === "agent"
                    ? "Agent"
                    : item.kind === "workflow"
                      ? "Workflow"
                      : item.kind === "tool"
                        ? "Tool"
                        : item.kind === "provider"
                          ? "Provider"
                          : item.kind === "model-catalog"
                            ? "Model catalog"
                            : "App"}{" "}
                  · {item.name}
                </Text>
              ))}
          </Stack>
        ) : null}
        {preview && preview.warnings.length > 0 ? (
          <Alert color="yellow" title="Some links will be left off">
            <Stack gap={4}>
              {preview.warnings.map((warning, index) => (
                <Text key={`${index}-${warning}`} size="sm">
                  {warning}
                </Text>
              ))}
            </Stack>
          </Alert>
        ) : null}
        {error ? (
          <Text size="sm" c="red">
            {error}
          </Text>
        ) : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button loading={busy && Boolean(preview)} disabled={!preview} onClick={() => void confirm()}>
            Import
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
