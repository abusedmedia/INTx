import { Button, Group, Modal, Stack, Text, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { messageOf } from "../api";

export type NewProviderInput = { name: string; baseUrl: string; secretName: string };

export function NewProviderModal({
  opened,
  onClose,
  onCreate,
}: {
  opened: boolean;
  onClose: () => void;
  onCreate: (input: NewProviderInput) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [secretName, setSecretName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setName("");
    setBaseUrl("");
    setSecretName("");
    setError(null);
    setCreating(false);
  }, [opened]);

  async function create() {
    setCreating(true);
    setError(null);
    try {
      await onCreate({ name, baseUrl, secretName });
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setCreating(false);
    }
  }

  const ready = name.trim().length > 0 && baseUrl.trim().length > 0 && secretName.trim().length > 0;

  return (
    <Modal opened={opened} onClose={onClose} title="New provider" centered closeOnClickOutside={!creating}>
      <Stack gap="md">
        <TextInput
          label="Name"
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          disabled={creating}
          maxLength={80}
        />
        <TextInput
          label="Base URL"
          description="https host. Calls are sent to /chat/completions on this URL."
          placeholder="https://api.example.com/v1"
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.currentTarget.value)}
          disabled={creating}
          maxLength={200}
        />
        <TextInput
          label="Secret name"
          description="Worker secret, such as LLM_GROQ. The value stays on the Worker."
          placeholder="LLM_GROQ"
          autoComplete="off"
          value={secretName}
          onChange={(event) => setSecretName(event.currentTarget.value)}
          disabled={creating}
          maxLength={52}
        />
        {error ? (
          <Text size="sm" c="red">
            {error}
          </Text>
        ) : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={creating}>
            Cancel
          </Button>
          <Button loading={creating} disabled={!ready} onClick={() => void create()}>
            Create
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
