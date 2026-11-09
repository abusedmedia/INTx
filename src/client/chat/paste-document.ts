import {
  documentTitleFromBody,
  MAX_DOCUMENT_CHARS,
  MAX_DOCUMENTS_PER_MESSAGE,
} from "../../worker/agents/agent-documents.ts";

export const MAX_CHAT_MESSAGE = 4000;
export { MAX_DOCUMENT_CHARS, MAX_DOCUMENTS_PER_MESSAGE, documentTitleFromBody };

export type DraftDocument = {
  id: string;
  title: string;
  body: string;
};

export type PasteDocumentDecision =
  | { action: "insert" }
  | { action: "attach"; title: string; body: string }
  | { action: "error"; error: string };

/** When a paste would push the draft past the message limit, attach it as a document instead. */
export function pasteDocumentDecision(
  draft: string,
  pasted: string,
  existingCount: number,
): PasteDocumentDecision {
  if (!pasted) return { action: "insert" };
  if (draft.length + pasted.length <= MAX_CHAT_MESSAGE) return { action: "insert" };
  if (existingCount >= MAX_DOCUMENTS_PER_MESSAGE) {
    return { action: "error", error: `Attach at most ${MAX_DOCUMENTS_PER_MESSAGE} documents.` };
  }
  if (pasted.length > MAX_DOCUMENT_CHARS) {
    return { action: "error", error: `Keep each document within ${MAX_DOCUMENT_CHARS} characters.` };
  }
  return { action: "attach", title: documentTitleFromBody(pasted), body: pasted };
}

export function formatDocumentCharacters(count: number): string {
  if (count < 1000) return `${count} characters`;
  if (count < 10_000) return `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k characters`;
  return `${Math.round(count / 1000)}k characters`;
}
