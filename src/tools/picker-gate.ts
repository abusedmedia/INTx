import { DOCUMENT_MIME, SPREADSHEET_MIME, type PickerRecord } from "./google-access.ts";

export type PickerDriveCall =
  | { kind: "list" }
  | { kind: "get"; fileId: string }
  | { kind: "download"; fileId: string }
  | { kind: "trash"; fileId: string }
  | { kind: "patch"; fileId: string; folderId: string }
  | { kind: "create"; metadata: Record<string, unknown> }
  | { kind: "upload"; fileId: string; folderId: string };

const WRITE_KINDS = new Set(["create", "upload", "patch", "trash"]);

export function drivePickerError(call: PickerDriveCall, items: readonly PickerRecord[], write: boolean): string | null {
  if (call.kind === "list") return null;
  if (WRITE_KINDS.has(call.kind) && !write) return "Turn on Write in Settings to change a file.";
  const known = new Set(items.map((item) => item.id));
  const folders = new Set(items.filter((item) => item.kind === "folder").map((item) => item.id));
  if (call.kind === "get" || call.kind === "download" || call.kind === "trash") {
    return known.has(call.fileId) ? null : "That file is not among the chosen files.";
  }
  if (call.kind === "patch") {
    if (!known.has(call.fileId)) return "That file is not among the chosen files.";
    if (call.folderId && !folders.has(call.folderId)) return "Choose a folder to move the file into.";
    return null;
  }
  if (call.kind === "create") {
    const parent = parentId(call.metadata);
    return parent && folders.has(parent) ? null : "Choose a folder to create the file in.";
  }
  if (!call.fileId) return call.folderId && folders.has(call.folderId) ? null : "Choose a folder to create the file in.";
  if (!known.has(call.fileId)) return "That file is not among the chosen files.";
  if (call.folderId && !folders.has(call.folderId)) return "Choose a folder to move the file into.";
  return null;
}

export function sheetsPickerError(spreadsheetId: string, items: readonly PickerRecord[]): string | null {
  const match = items.some((item) => item.id === spreadsheetId && item.mimeType === SPREADSHEET_MIME);
  return match ? null : "That spreadsheet is not among the chosen files.";
}

export function docsPickerError(documentId: string, items: readonly PickerRecord[]): string | null {
  const match = items.some((item) => item.id === documentId && item.mimeType === DOCUMENT_MIME);
  return match ? null : "That document is not among the chosen files.";
}

function parentId(metadata: Record<string, unknown>): string {
  const parents = metadata.parents;
  if (!Array.isArray(parents)) return "";
  return typeof parents[0] === "string" ? parents[0] : "";
}
