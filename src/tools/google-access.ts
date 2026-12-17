export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const FOLDER_MIME = "application/vnd.google-apps.folder";
export const SPREADSHEET_MIME = "application/vnd.google-apps.spreadsheet";
export const DOCUMENT_MIME = "application/vnd.google-apps.document";

export const PICKER_LIMIT = 64;

export type GoogleAccessMode = "full" | "picker";

export type PickerRecord = {
  id: string;
  name: string;
  mimeType: string;
  kind: "file" | "folder";
};

export function googleAccessMode(values: { access?: unknown } | undefined): GoogleAccessMode {
  return values?.access === "picker" ? "picker" : "full";
}

export function scopeTokens(scope: string): string[] {
  return scope.split(/\s+/).filter(Boolean);
}

/** Whole tokens only. `drive.file` starts with the full Drive scope URL and is not that scope. */
export function scopeHas(scope: string, token: string): boolean {
  return scopeTokens(scope).includes(token);
}

export function scopeHasFullDrive(scope: string): boolean {
  return scopeHas(scope, DRIVE_SCOPE);
}

/** Picker asks for `drive.file`. A returned full Drive scope is refused so an older grant cannot stay broad. */
export function grantedScopeFor(requested: string, returned: string): { scope: string } | { error: string } {
  const scope = returned.trim() || requested;
  const picker = scopeHas(requested, DRIVE_FILE_SCOPE) && !scopeHas(requested, DRIVE_SCOPE);
  if (!picker) return { scope };
  if (scopeHas(scope, DRIVE_SCOPE)) {
    return { error: "Google still granted full Drive. Remove this app under Google Account, then Connect again." };
  }
  if (!scopeHas(scope, DRIVE_FILE_SCOPE)) return { error: "Google did not grant access to the chosen files. Connect again." };
  return { scope };
}

export function pickerKind(mimeType: string): "file" | "folder" {
  return mimeType === FOLDER_MIME ? "folder" : "file";
}

const FILE_PLUGINS = new Set(["drive", "sheets", "docs"]);

export function describeFileTool(
  pluginKey: string,
  description: string,
  values: { access?: unknown } | undefined,
): string {
  if (!FILE_PLUGINS.has(pluginKey) || googleAccessMode(values) !== "picker") return description;
  if (description.includes("Access is Picker.")) return description;
  return `${description} Access is Picker. Call only ids from the chosen files. Do not browse the account. A folder is only a place to create a file.`;
}
