import { Button, Center, Group, Loader, Text } from "@mantine/core";
import Editor from "@monaco-editor/react";
import { useEffect, useState } from "react";
import { messageOf } from "../api";
import "./monaco";

export function CodeToolEditor({
  code,
  sourceKey,
  editing,
  locked,
  title = "Code",
  note,
  language = "javascript",
  extension = "js",
  onSave,
}: {
  code: string;
  sourceKey: string;
  editing: boolean;
  locked: boolean;
  title?: string;
  note?: string;
  language?: string;
  extension?: string;
  onSave: (code: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(code);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const readOnly = !editing || locked;
  const dirty = draft !== code;

  useEffect(() => {
    setDraft(code);
    setError(null);
  }, [code]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="intx-code-editor">
      <Group justify="space-between" gap="xs">
        <Text size="sm" fw={500}>
          {title}
        </Text>
        {editing ? (
          <Button size="xs" loading={saving} disabled={locked || !dirty} onClick={() => void save()}>
            Save
          </Button>
        ) : null}
      </Group>
      <div className="intx-code-editor-frame">
        <Editor
          height="100%"
          language={language}
          theme="light"
          path={`file:///${sourceKey}.${extension}`}
          value={draft}
          loading={
            <Center h="100%">
              <Loader size="sm" />
            </Center>
          }
          onChange={(value) => {
            if (readOnly) return;
            setDraft(value ?? "");
          }}
          options={{
            readOnly,
            minimap: { enabled: false },
            fontSize: 13,
            scrollBeyondLastLine: false,
            wordWrap: "on",
            tabSize: 2,
            automaticLayout: true,
            fixedOverflowWidgets: true,
            renderLineHighlight: "none",
            padding: { top: 8, bottom: 8 },
            ariaLabel: title,
          }}
        />
      </div>
      {error ? (
        <Text size="sm" c="red">
          {error}
        </Text>
      ) : null}
      {editing && dirty ? (
        <Text size="xs" c="dimmed">
          {note ?? "Test runs the saved source."}
        </Text>
      ) : null}
    </div>
  );
}
