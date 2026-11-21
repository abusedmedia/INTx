import {
  documentTitleFromFileName,
  MAX_DOCUMENT_CHARS,
} from "../agents/agent-documents.ts";

/** Same size cap as dictation and pasted images. */
export const MAX_EXTRACT_BYTES = 8 * 1024 * 1024;

const EXTRACT_EXTENSIONS = new Set([
  ".pdf",
  ".jpeg",
  ".jpg",
  ".png",
  ".webp",
  ".svg",
  ".gif",
  ".bmp",
  ".html",
  ".htm",
  ".xml",
  ".xlsx",
  ".xlsm",
  ".xlsb",
  ".xls",
  ".et",
  ".docx",
  ".ods",
  ".odt",
  ".numbers",
]);

const EXTRACT_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/svg+xml",
  "image/gif",
  "image/bmp",
  "text/html",
  "application/xml",
  "text/xml",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel.sheet.macroenabled.12",
  "application/vnd.ms-excel.sheet.binary.macroenabled.12",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.apple.numbers",
]);

/** File picker accept list for Workers AI toMarkdown formats. */
export const EXTRACT_DOCUMENT_ACCEPT = [
  ".pdf",
  ".jpeg",
  ".jpg",
  ".png",
  ".webp",
  ".svg",
  ".gif",
  ".bmp",
  ".html",
  ".htm",
  ".xml",
  ".xlsx",
  ".xlsm",
  ".xlsb",
  ".xls",
  ".docx",
  ".ods",
  ".odt",
  ".numbers",
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/svg+xml",
  "image/gif",
  "image/bmp",
  "text/html",
  "application/xml",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.apple.numbers",
].join(",");

export type ExtractUpload = {
  name: string;
  type: string;
  size: number;
  blob: Blob;
};

export type ExtractedDocument = {
  title: string;
  body: string;
};

function fileExtension(name: string): string {
  const base = name.replace(/^.*[/\\]/, "");
  const dot = base.lastIndexOf(".");
  if (dot < 0) return "";
  return base.slice(dot).toLowerCase();
}

export function isExtractableDocumentFile(file: { name: string; type: string }): boolean {
  const type = file.type.trim().toLowerCase();
  if (type.startsWith("image/")) return true;
  if (EXTRACT_TYPES.has(type)) return true;
  return EXTRACT_EXTENSIONS.has(fileExtension(file.name));
}

/** Map a toMarkdown conversion result to document body text, or throw. */
export function bodyFromConversion(result: ConversionResponse): string {
  if (result.format === "error") {
    throw new Error(result.error?.trim() || "The file could not be converted.");
  }
  const body = typeof result.data === "string" ? result.data.trim() : "";
  if (!body) throw new Error("The conversion returned no text.");
  return body;
}

export async function extractDocument(env: Env, file: ExtractUpload): Promise<ExtractedDocument> {
  if (!isExtractableDocumentFile(file)) {
    throw new Error("Attach a PDF, image, Office document, or similar file.");
  }
  if (file.size < 1) throw new Error("A document was empty.");
  if (file.size > MAX_EXTRACT_BYTES) throw new Error("Keep an attached file under 8 MB.");

  const name = file.name.replace(/^.*[/\\]/, "").trim() || "document";
  const type = file.type.trim() || undefined;
  const blob = type && file.blob.type !== type ? new Blob([file.blob], { type }) : file.blob;

  let result: ConversionResponse;
  try {
    result = await env.AI.toMarkdown(
      { name, blob },
      {
        conversionOptions: {
          output: { format: "text" },
          pdf: { metadata: false },
        },
      },
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Workers AI could not convert the file.";
    throw new Error(detail);
  }

  const body = bodyFromConversion(result);
  if (body.length > MAX_DOCUMENT_CHARS) {
    throw new Error(`Keep each document within ${MAX_DOCUMENT_CHARS} characters.`);
  }
  return { title: documentTitleFromFileName(name), body };
}
