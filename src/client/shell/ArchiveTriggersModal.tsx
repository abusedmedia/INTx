import { Button, Group, Modal, Stack, Text } from "@mantine/core";

export function ArchiveTriggersModal({
  opened,
  entityLabel,
  message,
  loading,
  onClose,
  onConfirm,
}: {
  opened: boolean;
  entityLabel: string;
  message: string;
  loading?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      opened={opened}
      onClose={() => {
        if (!loading) onClose();
      }}
      title={`Archive ${entityLabel}`}
    >
      <Stack>
        <Text size="sm">{message}</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button loading={loading} onClick={onConfirm}>
            Archive
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}