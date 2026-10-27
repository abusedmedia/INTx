import { Alert, Anchor, Button, Center, Container, Paper, Stack, Text, Title } from "@mantine/core";
import { useEffect, useState } from "react";

type InviteUser = { email: string; name: string };

async function acceptInvite(token: string): Promise<void> {
  const response = await fetch("/api/invitations/accept", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
}

export function InvitePage({ user }: { user: InviteUser | null }) {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") ?? "";
  const initialError = params.get("error");
  const [error, setError] = useState<string | null>(initialError);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(Boolean(user && token.length > 0 && !initialError));
  const valid = token.length > 0;

  useEffect(() => {
    if (!user || !valid || initialError) return;
    let cancelled = false;
    setBusy(true);
    acceptInvite(token)
      .then(() => {
        if (!cancelled) setAccepted(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "This invitation could not be accepted.");
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, valid, token, initialError]);

  async function onAccept() {
    setError(null);
    setBusy(true);
    try {
      await acceptInvite(token);
      setAccepted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "This invitation could not be accepted.");
    } finally {
      setBusy(false);
    }
  }

  const loginHref = `/auth/login?invite=${encodeURIComponent(token)}`;
  const returnPath = `/invite?token=${encodeURIComponent(token)}`;

  return (
    <Center mih="100vh" p="md" className="intx-signin-page">
      <Container size="sm">
        <Paper p="xl" radius="md" withBorder shadow="xs">
          <Stack gap="md">
            <Text className="intx-brand">INTx</Text>
            <Title order={2}>Invitation</Title>
            {!valid ? <Alert color="red">This invitation link is not valid.</Alert> : null}
            {valid && !user ? (
              <>
                <Text c="dimmed">Sign in with the Google account named on this invitation.</Text>
                <Button component="a" href={loginHref}>
                  Sign in with Google
                </Button>
              </>
            ) : null}
            {valid && user ? (
              <>
                <Text size="sm">Signed in as {user.email}</Text>
                {accepted ? (
                  <>
                    <Alert color="green">You are in this deployment with the groups on the invitation.</Alert>
                    <Anchor href="/">Continue</Anchor>
                  </>
                ) : (
                  <>
                    {error ? (
                      <Alert color="red" title="Could not accept">
                        {error}
                      </Alert>
                    ) : null}
                    {busy ? <Text size="sm">Accepting the invitation.</Text> : null}
                    {!busy && error ? (
                      <Button onClick={() => void onAccept()}>Try again</Button>
                    ) : null}
                    <form method="post" action="/auth/logout">
                      <input type="hidden" name="next" value={returnPath} />
                      <Button type="submit" variant="subtle" color="gray">
                        Sign out
                      </Button>
                    </form>
                  </>
                )}
              </>
            ) : null}
          </Stack>
        </Paper>
      </Container>
    </Center>
  );
}
