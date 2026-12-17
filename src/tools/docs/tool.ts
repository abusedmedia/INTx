import { googleAccessMode } from "../google-access.ts";
import { prefixedBinding } from "../instance-settings.ts";
import type { ToolParameters, ToolPlugin, ToolSettingValue } from "../types.ts";
import { docsWriteEnabled, operationsForWrite, runDocs, type DocsSecrets } from "./api.ts";

const DOCS_PREFIX = "DOCS_";

const baseParameters: ToolParameters = {
  type: "object",
  properties: {
    operation: {
      type: "string",
      enum: operationsForWrite(true),
      description:
        "list_tabs returns tab names. read returns the text of a tab. write replaces that text. append adds text at the end. write and append need Write on in Settings.",
    },
    documentId: {
      type: "string",
      description: "Document id from the Google Docs URL or from Drive. Required for every operation.",
    },
    tab: {
      type: "string",
      description:
        "Tab name for read, write, and append. Use list_tabs to see the names. Omit it to use the first tab.",
    },
    text: {
      type: "string",
      description:
        "Text for write and append. write replaces the tab. A trailing newline is kept by the document. append inserts this text at the end. Start it with a newline to begin a new paragraph.",
    },
  },
  required: ["operation", "documentId"],
};

const tool: ToolPlugin = {
  key: "docs",
  name: "Google Docs",
  description:
    "Uses the connected Google Docs account when the person asks to list tabs or read or change the text of a document. Pass documentId from the Docs URL or Drive. Pass tab for a tab. read returns that tab's text; omit tab to read the first tab. Write and append stay off until Write is on in Settings. Connect again after turning Write on. A personal account is that person's Docs. A shared account is the account connected for everyone. Returns short JSON. When the account is not connected, the result asks for a connection.",
  parameters: baseParameters,
  settings: [
    {
      type: "choice",
      key: "account",
      label: "Account",
      description:
        "Shared uses one Google account. Someone who can edit Tools connects it. Until then, a named refresh token on the Worker is used. Personal lets each person connect their own account. Personal does not use that Worker secret.",
      choices: ["shared", "personal"],
    },
    {
      type: "choice",
      key: "access",
      label: "Access",
      description:
        "Full grants every document the account can open. Picker grants only documents chosen after Connect. Choosing a folder does not include the documents inside it. Connect again after changing this. Picker does not use the Worker refresh token.",
      choices: ["full", "picker"],
    },
    {
      type: "secret",
      key: "clientId",
      label: "Client id",
      description: "Name of a Worker secret that holds the Google OAuth client id for Docs. It starts with DOCS_. The value stays on the Worker.",
      prefix: DOCS_PREFIX,
      default: "DOCS_CLIENT_ID",
    },
    {
      type: "secret",
      key: "clientSecret",
      label: "Client secret",
      description: "Name of a Worker secret that holds the Google OAuth client secret for Docs. It starts with DOCS_. The value stays on the Worker.",
      prefix: DOCS_PREFIX,
      default: "DOCS_CLIENT_SECRET",
    },
    {
      type: "secret",
      key: "refreshToken",
      label: "Refresh token",
      description:
        "Optional. Name of a Worker secret that holds a refresh token for a shared account until someone connects. It starts with DOCS_. Read-only needs documents.readonly. Write needs documents. Leave it empty to use Connect only. Personal accounts ignore it.",
      prefix: DOCS_PREFIX,
      optional: true,
    },
    {
      type: "secret",
      key: "pickerApiKey",
      label: "Picker API key",
      description:
        "Optional. Name of a Worker secret that holds the browser API key for Google Picker. It starts with DOCS_. Restrict the key by HTTP referrer. Picker needs it. Full access ignores it.",
      prefix: DOCS_PREFIX,
      optional: true,
    },
    {
      type: "string",
      key: "projectNumber",
      label: "Project number",
      description: "Cloud project number for Google Picker. It is the number on the project, not the OAuth client id. Picker needs it. Full access ignores it.",
      maxLength: 20,
      optional: true,
    },
    {
      type: "choice",
      key: "write",
      label: "Write",
      description:
        "Off keeps list_tabs and read only. On adds write and append. Connect again after turning this on so Google grants https://www.googleapis.com/auth/documents.",
      choices: ["off", "on"],
    },
  ],
  acceptSettings(values, mode) {
    const account = values.account === "personal" ? "personal" : values.account === "shared" ? "shared" : "";
    if (!account) return { error: "Choose Account personal or shared." };
    const write = typeof values.write === "string" ? values.write : "";
    if (write !== "off" && write !== "on") return { error: "Choose Write off or on." };
    if (mode === "enable" && !write) return { error: "Choose Write off or on." };
    const access = values.access === "picker" ? "picker" : "full";
    const projectNumber = typeof values.projectNumber === "string" ? values.projectNumber.trim() : "";
    if (projectNumber && !/^\d{1,20}$/.test(projectNumber)) return { error: "Enter the Cloud project number." };
    return { values: { ...values, account, write, access, projectNumber } };
  },
  parametersFor(values) {
    const write = docsWriteEnabled(values);
    const picker = googleAccessMode(values) === "picker";
    return {
      ...baseParameters,
      properties: {
        ...baseParameters.properties,
        documentId: picker
          ? {
              ...baseParameters.properties.documentId,
              description: "Document id from the chosen files. Required for every operation.",
            }
          : baseParameters.properties.documentId,
        operation: {
          ...baseParameters.properties.operation,
          enum: operationsForWrite(write),
          description: write
            ? "list_tabs returns tab names. read returns the text of a tab. write replaces that text. append adds text at the end."
            : "list_tabs returns tab names. read returns the text of a tab. Turn on Write in Settings for write and append.",
        },
      },
    };
  },
  code: `const accessToken = await refreshAccessToken(clientId, clientSecret, refreshToken);
if (operation === "read") {
  return fetch("https://docs.googleapis.com/v1/documents/" + documentId + "?includeTabsContent=true", {
    headers: { Authorization: "Bearer " + accessToken },
  });
}
return fetch("https://docs.googleapis.com/v1/documents/" + documentId + ":batchUpdate", {
  method: "POST",
  headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
  body: JSON.stringify({ requests: [{ insertText: { text: text, endOfSegmentLocation: {} } }] }),
});`,
  run(args, env, values) {
    const secrets = resolveDocsSecrets(env, values);
    if ("error" in secrets) return JSON.stringify({ error: secrets.error });
    return runDocs(args, secrets, docsWriteEnabled(values));
  },
};

type OptionalSecret = { token: string } | { empty: true } | { error: string };

export function resolveDocsClient(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): { clientId: string; clientSecret: string } | { error: string } {
  const clientId = secretValue(env, values, "clientId", "Client id");
  if (typeof clientId !== "string") return clientId;
  const clientSecret = secretValue(env, values, "clientSecret", "Client secret");
  if (typeof clientSecret !== "string") return clientSecret;
  return { clientId, clientSecret };
}

export function readDocsRefreshSecret(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): OptionalSecret {
  return optionalSecret(env, values, "refreshToken");
}

export function readDocsPickerKey(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): OptionalSecret {
  return optionalSecret(env, values, "pickerApiKey");
}

function resolveDocsSecrets(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): DocsSecrets | { error: string } {
  const client = resolveDocsClient(env, values);
  if ("error" in client) return client;
  const refresh = readDocsRefreshSecret(env, values);
  if ("empty" in refresh) return { error: "Name the refresh token." };
  if ("error" in refresh) return refresh;
  return { ...client, refreshToken: refresh.token };
}

function optionalSecret(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
  key: string,
): OptionalSecret {
  const raw = values?.[key];
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name) return { empty: true };
  const value = prefixedBinding(env as object, name, DOCS_PREFIX);
  if (typeof value !== "string" || !value.trim()) return { error: `${name} is not set on the Worker.` };
  return { token: value.trim() };
}

function secretValue(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
  key: string,
  label: string,
): string | { error: string } {
  const raw = values?.[key];
  const name = typeof raw === "string" ? raw : "";
  if (!name) return { error: `Name the ${label.toLowerCase()}.` };
  const value = prefixedBinding(env as object, name, DOCS_PREFIX);
  if (typeof value !== "string" || !value.trim()) return { error: `${name} is not set on the Worker.` };
  return value.trim();
}

export default tool;
