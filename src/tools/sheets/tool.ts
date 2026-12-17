import { googleAccessMode } from "../google-access.ts";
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
    "Uses the connected Google Sheets account when the person asks to list tabs or read or change cells in a spreadsheet. Pass spreadsheetId from the Sheets URL or Drive. Pass sheet for a tab. read returns every row in that tab; pass range to read a slice. Write and append stay off until Write is on in Settings. Connect again after turning Write on. A personal account is that person's Sheets. A shared account is the account connected for everyone. Returns short JSON. When the account is not connected, the result asks for a connection.",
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
        "Full grants every spreadsheet the account can open. Picker grants only spreadsheets chosen after Connect. Choosing a folder does not include the spreadsheets inside it. Connect again after changing this. Picker does not use the Worker refresh token.",
      choices: ["full", "picker"],
    },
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
        "Optional. Name of a Worker secret that holds a refresh token for a shared account until someone connects. It starts with SHEETS_. Read-only needs spreadsheets.readonly. Write needs spreadsheets. Leave it empty to use Connect only. Personal accounts ignore it.",
      prefix: SHEETS_PREFIX,
      optional: true,
    },
    {
      type: "secret",
      key: "pickerApiKey",
      label: "Picker API key",
      description:
        "Optional. Name of a Worker secret that holds the browser API key for Google Picker. It starts with SHEETS_. Restrict the key by HTTP referrer. Picker needs it. Full access ignores it.",
      prefix: SHEETS_PREFIX,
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
        "Off keeps list_sheets and read only. On adds write and append. Connect again after turning this on so Google grants https://www.googleapis.com/auth/spreadsheets.",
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
    const write = sheetsWriteEnabled(values);
    const picker = googleAccessMode(values) === "picker";
    return {
      ...baseParameters,
      properties: {
        ...baseParameters.properties,
        spreadsheetId: picker
          ? {
              ...baseParameters.properties.spreadsheetId,
              description: "Spreadsheet id from the chosen files. Required for every operation.",
            }
          : baseParameters.properties.spreadsheetId,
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

type OptionalSecret = { token: string } | { empty: true } | { error: string };

export function resolveSheetsClient(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): { clientId: string; clientSecret: string } | { error: string } {
  const clientId = secretValue(env, values, "clientId", "Client id");
  if (typeof clientId !== "string") return clientId;
  const clientSecret = secretValue(env, values, "clientSecret", "Client secret");
  if (typeof clientSecret !== "string") return clientSecret;
  return { clientId, clientSecret };
}

export function readSheetsRefreshSecret(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): OptionalSecret {
  return optionalSecret(env, values, "refreshToken");
}

export function readSheetsPickerKey(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): OptionalSecret {
  return optionalSecret(env, values, "pickerApiKey");
}

function resolveSheetsSecrets(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): SheetsSecrets | { error: string } {
  const client = resolveSheetsClient(env, values);
  if ("error" in client) return client;
  const refresh = readSheetsRefreshSecret(env, values);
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
  const value = prefixedBinding(env as object, name, SHEETS_PREFIX);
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
  const value = prefixedBinding(env as object, name, SHEETS_PREFIX);
  if (typeof value !== "string" || !value.trim()) return { error: `${name} is not set on the Worker.` };
  return value.trim();
}

export default tool;
