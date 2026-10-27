import { Alert, Button, Center, Container, Paper, Stack, Text, Title } from "@mantine/core";
import { useExtension } from "./extension";

export function SignIn() {
  const extension = useExtension();
  const params = new URLSearchParams(window.location.search);
  const error = params.get("error");
  return (
    <Center mih="100vh" p="md" className="intx-signin-page">
      <Container size="sm">
        <Paper p="xl" radius="md" withBorder shadow="xs">
          <Stack gap="md">
            <Text className="intx-brand">INTx</Text>
            <Title order={1}>Agents on your Cloudflare account</Title>
            <Text c="dimmed">Sign in with Google. Create agents in the sidebar and chat with each one.</Text>
            {error ? (
              <Alert color="red" title="Sign-in failed">
                {error}
              </Alert>
            ) : null}
            {extension.active ? (
              <Button size="md" onClick={() => extension.open("/auth/login")}>
                Sign in with Google
              </Button>
            ) : (
              <Button component="a" href="/auth/login" size="md">
                Sign in with Google
              </Button>
            )}
            {extension.active ? (
              <Text c="dimmed" size="sm">
                Sign-in opens this deployment in a tab. The panel uses that session.
              </Text>
            ) : null}
          </Stack>
        </Paper>
      </Container>
    </Center>
  );
}
