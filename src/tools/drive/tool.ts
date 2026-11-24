import { prefixedBinding } from "../instance-settings.ts";
import type { ToolPlugin, ToolSettingValue } from "../types.ts";
import { DRIVE_OPERATIONS, runDrive, type DriveSecrets } from "./api.ts";

const DRIVE_PREFIX = "DRIVE_";

const tool: ToolPlugin = {
  key: "drive",
  name: "Google Drive",
  description:
    "Uses this Google Drive account when the person asks to list, find, read, upload, or change a file or folder. Pass operation and the fields that operation needs. An empty folderId lists My Drive. Pass fileId from an earlier result. When that result includes resourceKey, pass the same resourceKey on get, download, update, or delete. delete moves the file to the trash. download exports a Google Doc, Sheet, or Slide as text. Returns a short JSON result.",
  parameters: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: DRIVE_OPERATIONS,
        description:
          "list and search take pageToken when the previous result has hasMore. upload creates a file. update changes the name, the folder, or the text of a stored file.",
      },
      fileId: {
        type: "string",
        description: "File id from an earlier result. Required for get, download, update, and delete.",
      },
      folderId: {
        type: "string",
        description:
          "Folder id. Empty lists My Drive. upload and create_folder place the new file here. search limits the search. update moves the file here.",
      },
      resourceKey: {
        type: "string",
        description:
          "resourceKey from an earlier list, search, or get result. Required for some link-shared files. On get, download, update, and delete it belongs to fileId. On list, search, upload, and create_folder it belongs to folderId.",
      },
      name: {
        type: "string",
        description: "Name for upload, create_folder, and update.",
      },
      query: {
        type: "string",
        description: "Text for search. Matches the name or the file text.",
      },
      pageToken: {
        type: "string",
        description: "pageToken from a result with hasMore. It continues that list or search.",
      },
      contents: {
        type: "string",
        description: "Text for upload, and for update of a stored file. upload creates a new file. A Google Doc, Sheet, or Slide is read through download.",
      },
    },
    required: ["operation"],
  },
  settings: [
    {
      type: "secret",
      key: "clientId",
      label: "Client id",
      description: "Name of a Worker secret that holds the Google OAuth client id for Drive. It starts with DRIVE_. The value stays on the Worker.",
      prefix: DRIVE_PREFIX,
      default: "DRIVE_CLIENT_ID",
    },
    {
      type: "secret",
      key: "clientSecret",
      label: "Client secret",
      description: "Name of a Worker secret that holds the Google OAuth client secret for Drive. It starts with DRIVE_. The value stays on the Worker.",
      prefix: DRIVE_PREFIX,
      default: "DRIVE_CLIENT_SECRET",
    },
    {
      type: "secret",
      key: "refreshToken",
      label: "Refresh token",
      description:
        "Name of a Worker secret that holds the refresh token from an offline Google authorization. It starts with DRIVE_. The authorization needs https://www.googleapis.com/auth/drive. The value stays on the Worker.",
      prefix: DRIVE_PREFIX,
      default: "DRIVE_REFRESH_TOKEN",
    },
  ],
  code: `const accessToken = await refreshAccessToken(clientId, clientSecret, refreshToken);
if (operation === "upload") {
  return fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart", {
    method: "POST",
    headers: { Authorization: "Bearer " + accessToken, "Content-Type": "multipart/related" },
    body: contents,
  });
}
if (operation === "download") {
  return fetch("https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media", {
    headers: { Authorization: "Bearer " + accessToken },
  });
}
return fetch("https://www.googleapis.com/drive/v3/files", {
  headers: { Authorization: "Bearer " + accessToken },
});`,
  run(args, env, values) {
    const secrets = resolveDriveSecrets(env, values);
    if ("error" in secrets) return JSON.stringify({ error: secrets.error });
    return runDrive(args, secrets);
  },
};

function resolveDriveSecrets(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): DriveSecrets | { error: string } {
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
  const value = prefixedBinding(env as object, name, DRIVE_PREFIX);
  if (typeof value !== "string" || !value.trim()) return { error: `${name} is not set on the Worker.` };
  return value.trim();
}

export default tool;
