import { Alert, Button, Center, Container, Loader, Paper, Stack, Text, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import { useExtension } from "./extension";
import { useBranding } from "./theme/AccentProvider";

export function SignIn() {
  const extension = useExtension();
  const { companyName, companyLogo } = useBranding();
  const params = new URLSearchParams(window.location.search);
  const error = params.get("error");
  const [allowSignup, setAllowSignup] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    let cancel = false;
    fetch("/api/theme")
      .then(async (response) => {
        if (cancel) return;
        if (!response.ok) {
          setAllowSignup(false);
          return;
        }
        const body = (await response.json()) as { allowSignup?: unknown };
        setAllowSignup(body.allowSignup === true);
      })
      .catch(() => {
        if (!cancel) setAllowSignup(false);
      });
    return () => {
      cancel = true;
    };
  }, []);

  const brand = companyLogo ? (
    <img className="intx-brand-logo" src={companyLogo} alt={companyName} />
  ) : (
    <Text className="intx-brand">{companyName}</Text>
  );

  if (allowSignup === undefined) {
    return (
      <Center mih="100vh" className="intx-signin-page">
        <Loader />
      </Center>
    );
  }

  if (!allowSignup) {
    return (
      <Center mih="100vh" p="md" className="intx-signin-page">
        <Container size="sm">
          <Paper p="xl" radius="md" withBorder shadow="xs">
            <Stack gap="md">
              {brand}
              <Title order={1}>Private tool</Title>
              <Text c="dimmed">This is a private tool. Sign-in is not open on this deployment.</Text>
            </Stack>
          </Paper>
        </Container>
      </Center>
    );
  }

  return (
    <Center mih="100vh" p="md" className="intx-signin-page">
      <Container size="sm">
        <Paper p="xl" radius="md" withBorder shadow="xs">
          <Stack gap="md">
            {brand}
            <Title order={1}>Agents on your Cloudflare account</Title>
            <Text c="dimmed">Sign in with the Google account an admin added.</Text>
            {error ? (
              <Alert color="red" title="Sign-in failed">
                {error === "not_allowed" ? "This Google account is not on the user list." : error}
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
