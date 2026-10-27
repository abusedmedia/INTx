import { Anchor, Stack, Text } from "@mantine/core";

export function NotAdmin() {
  return (
    <Stack gap="md">
      <Text>This Google account is not an admin for this deployment.</Text>
      <Anchor href="/agents">Back to agents</Anchor>
    </Stack>
  );
}
