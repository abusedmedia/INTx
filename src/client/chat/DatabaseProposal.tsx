import { Button, Code, Stack, Text } from "@mantine/core";
import { useRef, useState } from "react";
import type { DatabaseProposalView } from "../../widgets/database/proposal";

export type DatabaseProposalMode = "create-agent" | "configure" | "update-agent";

export function DatabaseProposal({
  proposal,
  mode = "create-agent",
  disabled,
  onConfirm,
}: {
  proposal: DatabaseProposalView;
  mode?: DatabaseProposalMode;
  disabled?: boolean;
  onConfirm?: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmingRef = useRef(false);
  const kind: DatabaseProposalMode =
    mode === "configure" ? "configure" : proposal.agentId ? "update-agent" : mode;
  const configure = kind === "configure";
  const updating = kind === "update-agent";

  async function confirm() {
    if (!onConfirm || confirmingRef.current || disabled) return;
    confirmingRef.current = true;
    setConfirming(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : configure || updating
            ? "The database calls could not be saved."
            : "The agent could not be created.",
      );
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
    }
  }

  return (
    <Stack gap="sm">
      <Stack gap={4}>
        <Text size="sm">
          {configure
            ? `Save these database calls on ${proposal.name}.`
            : updating
              ? `Update ${proposal.name} with these database changes.`
              : `Create an agent named ${proposal.name} for these records.`}
        </Text>
        <Text size="xs" c="dimmed">
          {proposal.instructions}
        </Text>
      </Stack>
      {proposal.statement.trim() ? (
        <Code block fz="xs">
          {proposal.statement}
        </Code>
      ) : null}
      <Stack gap={6}>
        {proposal.calls.map((call) => (
          <Stack key={call.name} gap={2}>
            <Text size="xs" c="dimmed" fw={500}>
              {call.name}
            </Text>
            <Code block fz="xs">
              {call.statement}
            </Code>
          </Stack>
        ))}
      </Stack>
      <Text size="xs" c="dimmed">
        {configure
          ? "Reply to change this plan. Confirm creates the table and saves the calls."
          : updating
            ? "Reply to change this plan. Confirm updates that agent and keeps it checked on this app."
            : "Reply to change this plan. Confirm creates the agent and checks it on this app."}
      </Text>
      {error ? (
        <Text size="sm" c="red">
          {error}
        </Text>
      ) : null}
      <Button loading={confirming} disabled={disabled || !onConfirm} onClick={() => void confirm()}>
        Confirm
      </Button>
    </Stack>
  );
}
