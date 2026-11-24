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
    "Uses this Google Docs account when the person asks to list tabs or read or change the text of a document. Pass documentId from the Docs URL or Drive. Pass tab for a tab. read returns that tab's text; omit tab to read the first tab. Write and append stay off until Write is on in Settings.",
  parameters: baseParameters,
  settings: [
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
        "Name of a Worker secret that holds the refresh token from an offline Google authorization. It starts with DOCS_. Read-only needs documents.readonly. Write needs documents. The value stays on the Worker.",
      prefix: DOCS_PREFIX,
      default: "DOCS_REFRESH_TOKEN",
    },
    {
      type: "choice",
      key: "write",
      label: "Write",
      description:
        "Off keeps list_tabs and read only. On adds write and append. The refresh token needs https://www.googleapis.com/auth/documents when Write is on.",
      choices: ["off", "on"],
    },
  ],
  acceptSettings(values, mode) {
    const write = typeof values.write === "string" ? values.write : "";
    if (write !== "off" && write !== "on") return { error: "Choose Write off or on." };
    if (mode === "enable" && !write) return { error: "Choose Write off or on." };
    return { values: { ...values, write } };
  },
  parametersFor(values) {
    const write = docsWriteEnabled(values);
    return {
      ...baseParameters,
      properties: {
        ...baseParameters.properties,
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

function resolveDocsSecrets(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): DocsSecrets | { error: string } {
  const clientId = secretValue(env, values, "clientId", "Client id");
  if (typeof clientId !== "string") return clientId;
  const clientSecret = secretValue(env, values, "clientSecret", "Client secret");
  if (typeof clientSecret !== "string") return clientSecret;
  const refreshToken = secretValue(env, values, "refreshToken", "Refresh token");
  if (typeof refreshToken !== "string") return refreshToken;
  return { clientId, clientSecret, refreshToken };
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
