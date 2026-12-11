import { Alert, Button, FileButton, Stack, Text } from "@mantine/core";
import { useState } from "react";
import { api, messageOf } from "../api";
import { downloadExport } from "../transfer/download";

type Change = {
  kind: "agent" | "app" | "workflow" | "tool";
  id: string;
  name: string;
  action: "create" | "replace" | "skip";
  warnings: string[];
};

type Preview = {
  changes: Change[];
  warnings: string[];
};

export function PromotePanel() {
  const [snapshot, setSnapshot] = useState<unknown>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [applied, setApplied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      await downloadExport("/api/admin/promote", "intx-promote.json");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function readFile(file: File | null) {
    if (!file) return;
    setBusy(true);
    setError(null);
    setPreview(null);
    setApplied(false);
    setSnapshot(null);
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const body = await api<Preview>("/api/admin/promote", {
        method: "POST",
        body: JSON.stringify({ snapshot: parsed, dryRun: true }),
      });
      setSnapshot(parsed);
      setPreview(body);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!snapshot) return;
    setBusy(true);
    setError(null);
    try {
      const body = await api<Preview>("/api/admin/promote", {
        method: "POST",
        body: JSON.stringify({ snapshot, dryRun: false }),
      });
      setPreview(body);
      setApplied(true);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const counts = count(preview?.changes ?? []);

  return (
    <Stack gap="md">
      <Text c="dimmed" size="sm">
        Move agents, apps, workflows, and tools to another deployment with the same ids. Chats, table
        rows, secret values, and API tokens stay on the instance where they were created. An item is
        replaced when the id already exists. Anything only on this deployment is left as it is. The
        owner must already be on the user list here, matched by email.
      </Text>
      <Button variant="default" loading={busy && !preview} onClick={() => void download()}>
        Download promotion
      </Button>
      <FileButton accept=".json,application/json" onChange={(file) => void readFile(file)} disabled={busy}>
        {(props) => (
          <Button {...props} variant="default">
            Choose promotion file
          </Button>
        )}
      </FileButton>
      {error ? (
        <Alert color="red" title="Could not promote">
          {error}
        </Alert>
      ) : null}
      {preview ? (
        <Stack gap="xs">
          <Text size="sm">
            {counts.create} to create, {counts.replace} to replace, {counts.skip} left off.
            {applied ? " Applied." : ""}
          </Text>
          {preview.warnings
            .filter((warning) => !preview.changes.some((change) => change.warnings.includes(warning)))
            .map((warning) => (
              <Text key={warning} size="sm">
                {warning}
              </Text>
            ))}
          {preview.changes.map((change) => (
            <Text key={`${change.kind}:${change.id}`} size="sm">
              {label(change.action)} {change.kind} {change.name}
              {change.warnings.length > 0 ? ` — ${change.warnings.join(" ")}` : ""}
            </Text>
          ))}
          {applied ? null : (
            <Button loading={busy} onClick={() => void apply()}>
              Apply promotion
            </Button>
          )}
        </Stack>
      ) : null}
    </Stack>
  );
}

function count(changes: readonly Change[]): { create: number; replace: number; skip: number } {
  return {
    create: changes.filter((change) => change.action === "create").length,
    replace: changes.filter((change) => change.action === "replace").length,
    skip: changes.filter((change) => change.action === "skip").length,
  };
}

function label(action: Change["action"]): string {
  if (action === "create") return "Create";
  if (action === "replace") return "Replace";
  return "Leave off";
}
