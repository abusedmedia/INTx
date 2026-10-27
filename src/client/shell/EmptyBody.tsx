import { Center, Stack, Text } from "@mantine/core";

export function EmptyBody({
  picture,
  sentence,
}: {
  picture: "agent" | "interface" | "tool";
  sentence: string;
}) {
  return (
    <Center className="intx-empty-body">
      <Stack align="center" gap="lg" maw={420} px="md">
        <EmptyArt picture={picture} />
        <Text c="dimmed" ta="center" size="md">
          {sentence}
        </Text>
      </Stack>
    </Center>
  );
}

function EmptyArt({ picture }: { picture: "agent" | "interface" | "tool" }) {
  if (picture === "agent") return <AgentArt />;
  if (picture === "interface") return <InterfaceArt />;
  return <ToolArt />;
}

function AgentArt() {
  return (
    <svg className="intx-empty-art" viewBox="0 0 240 180" aria-hidden="true">
      <circle cx="120" cy="92" r="72" fill="var(--mantine-primary-color-0)" />
      <rect x="46" y="36" width="148" height="116" rx="18" fill="var(--mantine-color-white)" stroke="var(--mantine-color-gray-3)" />
      <circle cx="72" cy="72" r="12" fill="var(--mantine-primary-color-2)" />
      <rect x="92" y="58" width="80" height="28" rx="14" fill="var(--mantine-primary-color-filled)" />
      <rect x="104" y="68" width="52" height="8" rx="4" fill="var(--mantine-color-white)" opacity="0.92" />
      <circle cx="168" cy="116" r="12" fill="var(--mantine-primary-color-4)" />
      <rect x="68" y="102" width="88" height="28" rx="14" fill="var(--mantine-color-gray-1)" />
      <rect x="82" y="112" width="48" height="8" rx="4" fill="var(--mantine-color-gray-5)" />
    </svg>
  );
}

function InterfaceArt() {
  return (
    <svg className="intx-empty-art" viewBox="0 0 240 180" aria-hidden="true">
      <circle cx="120" cy="92" r="72" fill="var(--mantine-primary-color-0)" />
      <rect x="62" y="28" width="116" height="128" rx="16" fill="var(--mantine-color-white)" stroke="var(--mantine-color-gray-3)" />
      <rect x="62" y="28" width="116" height="28" rx="16" fill="var(--mantine-primary-color-filled)" />
      <rect x="62" y="44" width="116" height="12" fill="var(--mantine-primary-color-filled)" />
      <circle cx="78" cy="39" r="3" fill="var(--mantine-color-white)" />
      <circle cx="90" cy="39" r="3" fill="var(--mantine-color-white)" opacity="0.7" />
      <circle cx="102" cy="39" r="3" fill="var(--mantine-color-white)" opacity="0.45" />
      <rect x="78" y="68" width="58" height="8" rx="4" fill="var(--mantine-color-gray-7)" />
      <rect x="78" y="84" width="84" height="6" rx="3" fill="var(--mantine-color-gray-4)" />
      <rect x="78" y="96" width="70" height="6" rx="3" fill="var(--mantine-color-gray-3)" />
      <rect x="78" y="114" width="36" height="22" rx="8" fill="var(--mantine-primary-color-1)" />
      <rect x="120" y="114" width="36" height="22" rx="8" fill="var(--mantine-primary-color-filled)" />
    </svg>
  );
}

function ToolArt() {
  return (
    <svg className="intx-empty-art" viewBox="0 0 240 180" aria-hidden="true">
      <circle cx="120" cy="92" r="72" fill="var(--mantine-primary-color-0)" />
      <rect x="58" y="36" width="124" height="112" rx="16" fill="var(--mantine-color-white)" stroke="var(--mantine-color-gray-3)" />
      <rect x="76" y="56" width="72" height="8" rx="4" fill="var(--mantine-color-gray-7)" />
      <rect x="76" y="74" width="88" height="6" rx="3" fill="var(--mantine-color-gray-4)" />
      <rect x="76" y="88" width="64" height="6" rx="3" fill="var(--mantine-color-gray-3)" />
      <rect x="76" y="112" width="40" height="20" rx="10" fill="var(--mantine-primary-color-filled)" />
      <circle cx="104" cy="122" r="6" fill="var(--mantine-color-white)" />
    </svg>
  );
}
