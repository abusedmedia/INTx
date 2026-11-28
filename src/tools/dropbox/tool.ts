import { prefixedBinding } from "../instance-settings.ts";
import type { ToolPlugin, ToolSettingValue } from "../types.ts";
import { DROPBOX_OPERATIONS, runDropbox, type DropboxSecrets } from "./api.ts";

const DROPBOX_PREFIX = "DROPBOX_";

const tool: ToolPlugin = {
  key: "dropbox",
  name: "Dropbox",
  description:
    "Uses this Dropbox account when the person asks to list, find, read, upload, share, or change a file or folder. Pass operation and the fields that operation needs. An empty path is the root. Returns a short JSON result.",
  parameters: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: DROPBOX_OPERATIONS,
        description:
          "list_folder starts at path. list_continue passes cursor for the next page of that listing. A cursor does not open a different path. create_shared_link makes a public download link for path. temporary_link is a short-lived direct file URL.",
      },
      path: {
        type: "string",
        description:
          "Path starting with /, or a Dropbox id. Empty lists or searches the root. This is the source path for move and copy. Required for create_shared_link.",
      },
      toPath: {
        type: "string",
        description: "Destination path for move and copy. Starts with /.",
      },
      query: {
        type: "string",
        description: "Text for search.",
      },
      cursor: {
        type: "string",
        description: "Cursor from a result with hasMore. Pass it with list_continue or search_continue. It continues that listing.",
      },
      limit: {
        type: "number",
        description:
          "For list_folder and list_continue, how many items to return. Defaults to 50. Pass -1 for no limit (keeps fetching pages until the folder is done or the result is too large).",
      },
      contents: {
        type: "string",
        description:
          "File body for upload. Plain text by default. With encoding base64, pass base64 (or a data URL) for an image or other binary file. At most about 350 KB decoded. Dropbox refuses the call when that path already exists.",
      },
      encoding: {
        type: "string",
        enum: ["text", "base64"],
        description: 'For upload: "text" (default) or "base64" for images and other binary files.',
      },
    },
    required: ["operation"],
  },
  settings: [
    {
      type: "secret",
      key: "appKey",
      label: "App key",
      description: "Name of a Worker secret that holds the Dropbox app key. It starts with DROPBOX_. The value stays on the Worker.",
      prefix: DROPBOX_PREFIX,
      default: "DROPBOX_APP_KEY",
    },
    {
      type: "secret",
      key: "appSecret",
      label: "App secret",
      description: "Name of a Worker secret that holds the Dropbox app secret. It starts with DROPBOX_. The value stays on the Worker.",
      prefix: DROPBOX_PREFIX,
      default: "DROPBOX_APP_SECRET",
    },
    {
      type: "secret",
      key: "refreshToken",
      label: "Refresh token",
      description:
        "Name of a Worker secret that holds the refresh token from an offline Dropbox authorization. It starts with DROPBOX_. The Dropbox app needs account_info.read, files.metadata.read, files.content.read, files.content.write, sharing.read, and sharing.write. The value stays on the Worker.",
      prefix: DROPBOX_PREFIX,
      default: "DROPBOX_REFRESH_TOKEN",
    },
  ],
  code: `const accessToken = await refreshAccessToken(appKey, appSecret, refreshToken);
if (operation === "upload") {
  return fetch("https://content.dropboxapi.com/2/files/upload", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/octet-stream",
      "Dropbox-API-Arg": JSON.stringify({ path, mode: "add" }),
    },
    body: encoding === "base64" ? decodeBase64(contents) : contents,
  });
}
if (operation === "download") {
  return fetch("https://content.dropboxapi.com/2/files/download", {
    method: "POST",
    headers: { Authorization: "Bearer " + accessToken, "Dropbox-API-Arg": JSON.stringify({ path }) },
  });
}
return fetch("https://api.dropboxapi.com" + endpoint, {
  method: "POST",
  headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
  body: JSON.stringify(body),
});`,
  run(args, env, values) {
    const secrets = resolveDropboxSecrets(env, values);
    if ("error" in secrets) return JSON.stringify({ error: secrets.error });
    return runDropbox(args, secrets);
  },
};

function resolveDropboxSecrets(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): DropboxSecrets | { error: string } {
  const appKey = secretValue(env, values, "appKey", "App key");
  if (typeof appKey !== "string") return appKey;
  const appSecret = secretValue(env, values, "appSecret", "App secret");
  if (typeof appSecret !== "string") return appSecret;
  const refreshToken = secretValue(env, values, "refreshToken", "Refresh token");
  if (typeof refreshToken !== "string") return refreshToken;
  return { appKey, appSecret, refreshToken };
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
  const value = prefixedBinding(env as object, name, DROPBOX_PREFIX);
  if (typeof value !== "string" || !value.trim()) return { error: `${name} is not set on the Worker.` };
  return value.trim();
}

export default tool;
