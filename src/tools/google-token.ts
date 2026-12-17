const TOKEN_URL = "https://oauth2.googleapis.com/token";

export type GoogleClientSecrets = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

export async function refreshGoogleAccess(
  secrets: GoogleClientSecrets,
  fetchImpl: typeof fetch = fetch,
): Promise<{ accessToken: string; expiresIn: number } | { error: string }> {
  let response: Response;
  try {
    response = await fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: secrets.refreshToken,
        client_id: secrets.clientId,
        client_secret: secrets.clientSecret,
      }).toString(),
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { error: "Google could not be reached." };
  }
  let json: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(await response.text()) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) json = parsed as Record<string, unknown>;
  } catch {
    return { error: "Google did not return a token." };
  }
  const accessToken = typeof json.access_token === "string" ? json.access_token : "";
  const expiresIn = typeof json.expires_in === "number" && Number.isFinite(json.expires_in) ? json.expires_in : 0;
  if (!response.ok || !accessToken) return { error: "Google did not refresh the token." };
  return { accessToken, expiresIn };
}
