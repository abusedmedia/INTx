import { prefixedBinding } from "../instance-settings.ts";
import type { ToolParameters, ToolPlugin, ToolSettingValue } from "../types.ts";
import { gmailDraftsEnabled, GMAIL_COMPOSE_SCOPE, GMAIL_READ_SCOPE, operationsForDrafts, runGmail, type GmailSecrets } from "./api.ts";

const GMAIL_PREFIX = "GMAIL_";

const baseParameters: ToolParameters = {
  type: "object",
  properties: {
    operation: {
      type: "string",
      enum: operationsForDrafts(true),
      description:
        "search finds messages. get reads one message. Draft operations stay off until Drafts is on in Settings.",
    },
    query: { type: "string", description: "Gmail search query for search, such as from:someone newer_than:7d." },
    pageToken: { type: "string", description: "pageToken from a previous search or list_drafts result." },
    messageId: { type: "string", description: "Message id from search. Required for get." },
    draftId: { type: "string", description: "Draft id from list_drafts. Required for get_draft, update_draft, and delete_draft." },
    to: { type: "string", description: "Recipient for create_draft and update_draft." },
    subject: { type: "string", description: "Subject for create_draft and update_draft." },
    body: { type: "string", description: "Plain-text body for create_draft and update_draft." },
  },
  required: ["operation"],
};

const tool: ToolPlugin = {
  key: "gmail",
  name: "Gmail",
  description:
    "Uses the connected Gmail account when the person asks to search mail, read a message, or work with drafts. Pass operation and the fields that operation needs. Search uses Gmail query syntax. get uses a message id from search. Drafts stay off until Drafts is on in Settings. A personal account is that person's mailbox. A shared account is the mailbox connected for everyone. Returns short JSON. When the account is not connected, the result asks for a connection.",
  parameters: baseParameters,
  settings: [
    {
      type: "choice",
      key: "account",
      label: "Account",
      description:
        "Personal lets each person connect their own Gmail from an app or an agent that uses this tool. Shared uses one mailbox that someone who can edit Tools connects.",
      choices: ["personal", "shared"],
    },
    {
      type: "choice",
      key: "drafts",
      label: "Drafts",
      description: `Off keeps search and get. On adds draft operations. Connect again after turning this on so Google grants ${GMAIL_COMPOSE_SCOPE}.`,
      choices: ["off", "on"],
    },
    {
      type: "secret",
      key: "clientId",
      label: "Client id",
      description: "Name of a Worker secret that holds the Google OAuth client id for Gmail. It starts with GMAIL_. The value stays on the Worker.",
      prefix: GMAIL_PREFIX,
      default: "GMAIL_CLIENT_ID",
    },
    {
      type: "secret",
      key: "clientSecret",
      label: "Client secret",
      description: "Name of a Worker secret that holds the Google OAuth client secret for Gmail. It starts with GMAIL_. The value stays on the Worker.",
      prefix: GMAIL_PREFIX,
      default: "GMAIL_CLIENT_SECRET",
    },
  ],
  acceptSettings(values, mode) {
    const account = values.account === "shared" ? "shared" : "personal";
    const drafts = values.drafts === "on" ? "on" : "off";
    if (mode === "enable" && values.account !== "shared" && values.account !== "personal") {
      return { error: "Choose Account personal or shared." };
    }
    if (mode === "enable" && values.drafts !== "off" && values.drafts !== "on") {
      return { error: "Choose Drafts off or on." };
    }
    return { values: { ...values, account, drafts } };
  },
  parametersFor(values) {
    const drafts = gmailDraftsEnabled(values);
    return {
      ...baseParameters,
      properties: {
        ...baseParameters.properties,
        operation: {
          ...baseParameters.properties.operation,
          enum: operationsForDrafts(drafts),
          description: drafts
            ? "search finds messages. get reads one message. list_drafts, get_draft, create_draft, update_draft, and delete_draft change drafts."
            : "search finds messages. get reads one message. Turn on Drafts in Settings for draft operations.",
        },
      },
    };
  },
  code: `const accessToken = await refreshAccessToken(clientId, clientSecret, refreshToken);
if (operation === "search") {
  return fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages?q=" + encodeURIComponent(query), {
    headers: { Authorization: "Bearer " + accessToken },
  });
}
return fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/" + messageId, {
  headers: { Authorization: "Bearer " + accessToken },
});`,
  run(args, env, values) {
    const secrets = resolveGmailSecrets(env, values);
    if ("error" in secrets) return JSON.stringify({ error: secrets.error });
    return runGmail(args, { ...secrets, refreshToken: "" }, gmailDraftsEnabled(values));
  },
};

export function resolveGmailSecrets(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): { clientId: string; clientSecret: string } | { error: string } {
  const clientId = secretValue(env, values, "clientId", "Client id");
  if (typeof clientId !== "string") return clientId;
  const clientSecret = secretValue(env, values, "clientSecret", "Client secret");
  if (typeof clientSecret !== "string") return clientSecret;
  return { clientId, clientSecret };
}

function secretValue(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
  key: string,
  label: string,
): string | { error: string } {
  const name = typeof values?.[key] === "string" ? values[key] : "";
  if (!name) return { error: `Name the ${label.toLowerCase()} secret.` };
  const value = prefixedBinding(env as object, name, GMAIL_PREFIX);
  if (typeof value !== "string" || !value.trim()) return { error: `${name} is not set on the Worker.` };
  return value.trim();
}

export { GMAIL_READ_SCOPE };

export default tool;
