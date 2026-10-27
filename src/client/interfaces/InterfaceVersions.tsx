import { Center, Stack, Text, UnstyledButton } from "@mantine/core";

export type InterfaceVersionPick = {
  id: string;
  seq: number;
  createdAt: string;
  label: string;
  current: boolean;
};

type InterfaceVersionsProps = {
  versions: InterfaceVersionPick[];
  disabled?: boolean;
  emptyLabel?: string;
  onSelect: (versionId: string) => void;
};

export function InterfaceVersions({
  versions,
  disabled = false,
  emptyLabel = "Versions appear here after a turn changes the page.",
  onSelect,
}: InterfaceVersionsProps) {
  if (versions.length === 0) {
    return (
      <Center className="intx-interface-versions-empty">
        <Text size="sm" c="dimmed" ta="center" px="md">
          {emptyLabel}
        </Text>
      </Center>
    );
  }
  return (
    <Stack gap={2} className="intx-interface-versions">
      {[...versions].reverse().map((version) => (
        <UnstyledButton
          key={version.id}
          className={`intx-interface-version${version.current ? " intx-interface-version--current" : ""}`}
          disabled={disabled || version.current}
          onClick={() => onSelect(version.id)}
          aria-current={version.current ? "true" : undefined}
        >
          <Text size="xs" fw={500} span>
            v{version.seq}
          </Text>
          <Text size="xs" c="dimmed" lineClamp={2} span className="intx-interface-version-label">
            {version.label}
          </Text>
        </UnstyledButton>
      ))}
    </Stack>
  );
}
