import type { Hono } from "hono";
import { accountMode, connectionRequired, grantSubject, type AccountMode } from "../../tools/connection.ts";
import { gmailDraftsEnabled, gmailScopes, runGmail } from "../../tools/gmail/api.ts";
import { resolveGmailSecrets } from "../../tools/gmail/tool.ts";
import type { ToolCallContext, ToolSettingValue } from "../../tools/types.ts";
import type { AppEnv } from "../auth/auth.ts";
import { readStoredGrant } from "./tool-oauth-store.ts";
import { readGoogleGrant } from "./google-file-run.ts";
import { beginGoogleOauth, finishGoogleOauth, GMAIL_CALLBACK_PATH } from "./google-tool-oauth.ts";

const GMAIL_PROVIDERS = new Set(["gmail"]);

export function mountGmailOauth(app: Hono<AppEnv>): void {
  app.get(GMAIL_CALLBACK_PATH, (c) => finishGoogleOauth(c, GMAIL_PROVIDERS));
}

export async function beginGmailOauth(
  env: Env,
  userId: string,
  toolKey: string,
  requestUrl: string,
  values: Record<string, ToolSettingValue>,
  returnPath: string,
): Promise<{ url: string } | { error: string }> {
  const secrets = resolveGmailSecrets(env, values);
  if ("error" in secrets) return secrets;
  return beginGoogleOauth(env, {
    userId,
    toolKey,
    requestUrl,
    returnPath,
    clientId: secrets.clientId,
    clientSecret: secrets.clientSecret,
    scope: gmailScopes(gmailDraftsEnabled(values)),
    provider: "gmail",
    mode: accountMode(values, "personal"),
    callbackPath: GMAIL_CALLBACK_PATH,
  });
}

export async function gmailConnected(env: Env, toolKey: string, subject: string): Promise<boolean> {
  const row = await readStoredGrant(env, toolKey, subject);
  return Boolean(row && row.provider === "gmail" && row.refresh_token);
}

export async function runGmailTool(
  env: Env,
  toolKey: string,
  name: string,
  values: Record<string, ToolSettingValue>,
  args: Record<string, unknown>,
  context?: ToolCallContext,
): Promise<string> {
  const mode = accountMode(values, "personal");
  const userId = context?.userId?.trim() ?? "";
  if (mode === "personal" && !userId) return connectionRequired(toolKey, name, mode);
  const subject = grantSubject(mode, userId);
  const secrets = resolveGmailSecrets(env, values);
  if ("error" in secrets) return JSON.stringify(secrets);
  const grant = await readGoogleGrant(env, toolKey, subject, "gmail");
  if (!grant) return connectionRequired(toolKey, name, mode);
  return runGmail(args, { ...secrets, refreshToken: grant.refreshToken }, gmailDraftsEnabled(values));
}

export function gmailMode(values: Record<string, ToolSettingValue> | undefined): AccountMode {
  return accountMode(values, "personal");
}
