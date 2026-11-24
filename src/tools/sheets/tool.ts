import { prefixedBinding } from "../instance-settings.ts";
import type { ToolParameters, ToolPlugin, ToolSettingValue } from "../types.ts";
import {
  operationsForWrite,
  runSheets,
  sheetsWriteEnabled,
  type SheetsSecrets,
} from "./api.ts";

const SHEETS_PREFIX = "SHEETS_";

const baseParameters: ToolParameters = {
  type: "object",
  properties: {
    operation: {
      type: "string",
      enum: operationsForWrite(true),
      description:
        "list_sheets returns tab names. read returns rows for a sheet. write replaces a range. append adds rows. write and append need Write on in Settings.",
    },
    spreadsheetId: {
      type: "string",
      description: "Spreadsheet id from the Google Sheets URL or from Drive. Required for every operation.",
    },
    sheet: {
      type: "string",
      description: "Tab name for read, write, and append. Use list_sheets to see the names.",
    },
    range: {
      type: "string",
      description:
        "Optional A1 range without the sheet name, such as A1:D20. Omit it to read or write the whole tab. Use a range when only part of a large sheet is needed. append uses the sheet (or this range) as the table to grow.",
    },
    values: {
      type: "array",
      description: "Rows for write and append. A list of rows; each row is a list of cell values.",
    },
  },
  required: ["operation", "spreadsheetId"],
};

const tool: ToolPlugin = {
  key: "sheets",
  name: "Google Sheets",
  description:
    "Uses this Google Sheets account when the person asks to list tabs or read or change cells in a spreadsheet. Pass spreadsheetId from the Sheets URL or Drive. Pass sheet for a tab. read returns every row in that tab; pass range to read a slice. Write and append stay off until Write is on in Settings.",
  parameters: baseParameters,
  settings: [
    {
      type: "secret",
      key: "clientId",
      label: "Client id",
      description: "Name of a Worker secret that holds the Google OAuth client id for Sheets. It starts with SHEETS_. The value stays on the Worker.",
      prefix: SHEETS_PREFIX,
      default: "SHEETS_CLIENT_ID",
    },
    {
      type: "secret",
      key: "clientSecret",
      label: "Client secret",
      description: "Name of a Worker secret that holds the Google OAuth client secret for Sheets. It starts with SHEETS_. The value stays on the Worker.",
      prefix: SHEETS_PREFIX,
      default: "SHEETS_CLIENT_SECRET",
    },
    {
      type: "secret",
      key: "refreshToken",
      label: "Refresh token",
      description:
        "Name of a Worker secret that holds the refresh token from an offline Google authorization. It starts with SHEETS_. Read-only needs spreadsheets.readonly. Write needs spreadsheets. The value stays on the Worker.",
      prefix: SHEETS_PREFIX,
      default: "SHEETS_REFRESH_TOKEN",
    },
    {
      type: "choice",
      key: "write",
      label: "Write",
      description:
        "Off keeps list_sheets and read only. On adds write and append. The refresh token needs https://www.googleapis.com/auth/spreadsheets when Write is on.",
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
    const write = sheetsWriteEnabled(values);
    return {
      ...baseParameters,
      properties: {
        ...baseParameters.properties,
        operation: {
          ...baseParameters.properties.operation,
          enum: operationsForWrite(write),
          description: write
            ? "list_sheets returns tab names. read returns rows. write replaces a range. append adds rows."
            : "list_sheets returns tab names. read returns rows. Turn on Write in Settings for write and append.",
        },
      },
    };
  },
  code: `const accessToken = await refreshAccessToken(clientId, clientSecret, refreshToken);
if (operation === "read") {
  return fetch("https://sheets.googleapis.com/v4/spreadsheets/" + spreadsheetId + "/values/" + encodeURIComponent(sheet), {
    headers: { Authorization: "Bearer " + accessToken },
  });
}
return fetch("https://sheets.googleapis.com/v4/spreadsheets/" + spreadsheetId + "?fields=sheets.properties", {
  headers: { Authorization: "Bearer " + accessToken },
});`,
  run(args, env, values) {
    const secrets = resolveSheetsSecrets(env, values);
    if ("error" in secrets) return JSON.stringify({ error: secrets.error });
    return runSheets(args, secrets, sheetsWriteEnabled(values));
  },
};

function resolveSheetsSecrets(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): SheetsSecrets | { error: string } {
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
  const value = prefixedBinding(env as object, name, SHEETS_PREFIX);
  if (typeof value !== "string" || !value.trim()) return { error: `${name} is not set on the Worker.` };
  return value.trim();
}

export default tool;
