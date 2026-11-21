import {
  documentTitleFromBody,
  documentTitleFromFileName,
  MAX_DOCUMENT_CHARS,
  MAX_DOCUMENT_TITLE,
  MAX_DOCUMENTS_PER_MESSAGE,
} from "../../worker/agents/agent-documents.ts";
import {
  EXTRACT_DOCUMENT_ACCEPT,
  isExtractableDocumentFile,
} from "../../worker/chat/extract.ts";

export const MAX_CHAT_MESSAGE = 4000;
export {
  documentTitleFromBody,
  documentTitleFromFileName,
  EXTRACT_DOCUMENT_ACCEPT,
  isExtractableDocumentFile,
  MAX_DOCUMENT_CHARS,
  MAX_DOCUMENTS_PER_MESSAGE,
};

/** File picker accept list for plain-text documents read on the client. */
export const TEXT_DOCUMENT_ACCEPT = [
  ".txt",
  ".md",
  ".markdown",
  ".csv",
  ".tsv",
  ".json",
  ".log",
  ".text",
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/tab-separated-values",
  "application/json",
].join(",");

/** Combined accept list when chat documents are enabled. */
export const ATTACH_DOCUMENT_ACCEPT = `${TEXT_DOCUMENT_ACCEPT},${EXTRACT_DOCUMENT_ACCEPT}`;

const TEXT_DOCUMENT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".csv",
  ".tsv",
  ".json",
  ".log",
  ".text",
]);

const TEXT_DOCUMENT_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/tab-separated-values",
  "application/json",
  "application/csv",
]);

/** Refuse reading a file whose byte size cannot fit the document character limit (UTF-8 worst case). */
export const MAX_TEXT_DOCUMENT_BYTES = MAX_DOCUMENT_CHARS * 4;

export type DraftDocument = {
  id: string;
  title: string;
  body: string;
};

export type PasteDocumentDecision =
  | { action: "insert" }
  | { action: "attach"; title: string; body: string }
  | { action: "error"; error: string };

export type AttachDocumentDecision =
  | { action: "attach"; title: string; body: string }
  | { action: "error"; error: string };

function fileExtension(name: string): string {
  const base = name.replace(/^.*[/\\]/, "");
  const dot = base.lastIndexOf(".");
  if (dot < 0) return "";
  return base.slice(dot).toLowerCase();
}

export function isTextDocumentFile(file: { name: string; type: string }): boolean {
  const type = file.type.trim().toLowerCase();
  // HTML/XML go through Workers AI toMarkdown instead of a raw source paste.
  if (type === "text/html" || type === "text/xml" || type === "application/xml") return false;
  if (TEXT_DOCUMENT_TYPES.has(type)) return true;
  if (type.startsWith("text/")) return true;
  return TEXT_DOCUMENT_EXTENSIONS.has(fileExtension(file.name));
}

/** Attach a body as a document chip. Used for long pastes and for text file picks. */
export function attachDocumentDecision(
  title: string,
  body: string,
  existingCount: number,
): AttachDocumentDecision {
  if (existingCount >= MAX_DOCUMENTS_PER_MESSAGE) {
    return { action: "error", error: `Attach at most ${MAX_DOCUMENTS_PER_MESSAGE} documents.` };
  }
  if (!body) return { action: "error", error: "A document was empty." };
  if (body.length > MAX_DOCUMENT_CHARS) {
    return { action: "error", error: `Keep each document within ${MAX_DOCUMENT_CHARS} characters.` };
  }
  const trimmed = title.trim().slice(0, MAX_DOCUMENT_TITLE);
  return { action: "attach", title: trimmed || documentTitleFromBody(body), body };
}

/** When a paste would push the draft past the message limit, attach it as a document instead. */
export function pasteDocumentDecision(
  draft: string,
  pasted: string,
  existingCount: number,
): PasteDocumentDecision {
  if (!pasted) return { action: "insert" };
  if (draft.length + pasted.length <= MAX_CHAT_MESSAGE) return { action: "insert" };
  const decision = attachDocumentDecision(documentTitleFromBody(pasted), pasted, existingCount);
  if (decision.action === "error") return decision;
  return decision;
}

/** Read a picked text file into a document draft, or return an error string. */
export async function readTextDocumentFile(
  file: File,
  existingCount: number,
): Promise<AttachDocumentDecision> {
  if (!isTextDocumentFile(file)) {
    return { action: "error", error: "Attach a text file (.txt, .md, .csv, .json, or similar)." };
  }
  if (file.size < 1) return { action: "error", error: "A document was empty." };
  if (file.size > MAX_TEXT_DOCUMENT_BYTES) {
    return { action: "error", error: `Keep each document within ${MAX_DOCUMENT_CHARS} characters.` };
  }
  let body: string;
  try {
    body = await file.text();
  } catch {
    return { action: "error", error: "The file could not be read." };
  }
  return attachDocumentDecision(documentTitleFromFileName(file.name), body, existingCount);
}

/** Convert a PDF, image, or Office file via /api/extract into a document draft. */
export async function extractDocumentFile(
  file: File,
  existingCount: number,
): Promise<AttachDocumentDecision> {
  if (existingCount >= MAX_DOCUMENTS_PER_MESSAGE) {
    return { action: "error", error: `Attach at most ${MAX_DOCUMENTS_PER_MESSAGE} documents.` };
  }
  if (!isExtractableDocumentFile(file)) {
    return { action: "error", error: "Attach a PDF, image, Office document, or similar file." };
  }
  try {
    const form = new FormData();
    form.append("file", file, file.name || "document");
    const response = await fetch("/api/extract", { method: "POST", body: form });
    const body = (await response.json().catch(() => ({}))) as {
      title?: string;
      body?: string;
      error?: string;
    };
    if (!response.ok) {
      return { action: "error", error: body.error ?? `Request failed (${response.status})` };
    }
    return attachDocumentDecision(
      typeof body.title === "string" ? body.title : documentTitleFromFileName(file.name),
      typeof body.body === "string" ? body.body : "",
      existingCount,
    );
  } catch {
    return { action: "error", error: "The file could not be converted." };
  }
}

export function formatDocumentCharacters(count: number): string {
  if (count < 1000) return `${count} characters`;
  if (count < 10_000) return `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k characters`;
  return `${Math.round(count / 1000)}k characters`;
}
