import { Button, Group, Modal, Stack, Text, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { api, messageOf } from "../api";
import { AgentPromptComposer } from "./AgentPromptComposer";

export type NewAgentInput = { name: string; instructions: string };

export function NewAgentModal({
  opened,
  onClose,
  onCreate,
}: {
  opened: boolean;
  onClose: () => void;
  onCreate: (input: NewAgentInput) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [loadingDefaults, setLoadingDefaults] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setName("");
    setInstructions("");
    setError(null);
    setLoadingDefaults(true);
    void api<{ instructions: string }>("/api/agents/defaults")
      .then((body) => setInstructions(body.instructions ?? ""))
      .catch(() => undefined)
      .finally(() => setLoadingDefaults(false));
  }, [opened]);

  async function create() {
    const trimmedName = name.trim();
    const trimmedInstructions = instructions.trim();
    if (trimmedInstructions.length < 1) {
      setError("Write instructions for the agent.");
      return;
    }
    setCreating(true);
    setError(null);
    try {
      await onCreate({
        name: trimmedName,
        instructions: trimmedInstructions,
      });
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setCreating(false);
    }
  }

  const busy = creating || loadingDefaults;

  return (
    <Modal opened={opened} onClose={onClose} title="New agent" size="lg" centered>
      <Stack gap="md">
        <TextInput
          label="Name"
          description="Optional. Leave empty for Agent 1, Agent 2, and so on."
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          disabled={busy}
          maxLength={80}
        />
        {loadingDefaults ? (
          <Text size="sm" c="dimmed">
            Loading the default prompt…
          </Text>
        ) : (
          <AgentPromptComposer
            name={name}
            instructions={instructions}
            onInstructionsChange={setInstructions}
            disabled={busy}
          />
        )}
        {error ? (
          <Text size="sm" c="red">
            {error}
          </Text>
        ) : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={creating}>
            Cancel
          </Button>
          <Button loading={creating} disabled={busy || instructions.trim().length < 1} onClick={() => void create()}>
            Create agent
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
