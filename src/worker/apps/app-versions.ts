import type {
  AppMessage,
  AppRecord,
  AppVersionRow,
  AppVersionSummary,
} from "./apps-db.ts";
import { cutAtUserMessage } from "../chat/edit-message.ts";

export const PREVIOUS_PAGE_LABEL = "Previous page";
export const VERSION_LABEL_MAX = 80;

export type VersionTurnPlan = {
  dropFromMessageId: string | null;
  dropVersionIds: string[];
  snapshotPriorSource: boolean;
  commitSource: boolean;
  /** Seq of the new source version when commitSource is true. */
  nextSeq: number;
};

export type MessageEditRewind = {
  source: string;
  inputSchema: string;
  headVersionId: string | null;
};

export type MessageEditPlan = {
  history: AppMessage[];
  dropFromMessageId: string;
  dropVersionIds: string[];
  rewind: MessageEditRewind | null;
};

/** Messages visible for the open version: everything before the next version's user message. */
export function messagesThroughVersion(
  messages: AppMessage[],
  versions: AppVersionRow[],
  headVersionId: string | null,
): AppMessage[] {
  if (!headVersionId || versions.length === 0) return messages;
  const ordered = [...versions].sort((a, b) => a.seq - b.seq);
  const headIndex = ordered.findIndex((row) => row.id === headVersionId);
  if (headIndex < 0) return messages;
  const next = ordered[headIndex + 1];
  if (!next?.userMessageId) return messages;
  const cut = messages.findIndex((message) => message.id === next.userMessageId);
  if (cut < 0) return messages;
  return messages.slice(0, cut);
}

/** An edited user message replaces itself. Later messages and the versions they saved are removed. */
export function planMessageEdit(
  messages: readonly AppMessage[],
  versions: readonly AppVersionRow[],
  messageId: string,
): MessageEditPlan | { error: string } {
  const cut = cutAtUserMessage(messages, messageId);
  if ("error" in cut) return cut;
  const removed = new Set(cut.from.map((message) => message.id));
  const ordered = [...versions].sort((a, b) => a.seq - b.seq);
  const dropVersionIds = ordered
    .filter(
      (row) =>
        (row.userMessageId != null && removed.has(row.userMessageId)) ||
        (row.assistantMessageId != null && removed.has(row.assistantMessageId)),
    )
    .map((row) => row.id);
  const dropped = new Set(dropVersionIds);
  const kept = ordered.filter((row) => !dropped.has(row.id));
  const head = kept.length > 0 ? kept[kept.length - 1] : null;
  return {
    history: cut.before,
    dropFromMessageId: messageId,
    dropVersionIds,
    rewind:
      dropVersionIds.length === 0
        ? null
        : {
            source: head?.source ?? "",
            inputSchema: head?.inputSchema ?? "",
            headVersionId: head?.id ?? null,
          },
  };
}

/** Versions and message cut point removed when a turn continues from a non-latest head. */
export function planVersionTurn(
  versions: AppVersionRow[],
  headVersionId: string | null,
  currentSource: string,
  changed: boolean,
): VersionTurnPlan {
  const ordered = [...versions].sort((a, b) => a.seq - b.seq);
  const headIndex = headVersionId ? ordered.findIndex((row) => row.id === headVersionId) : -1;
  const later = headIndex >= 0 ? ordered.slice(headIndex + 1) : [];
  const nextAfterHead = later[0] ?? null;
  const kept = headIndex >= 0 ? ordered.slice(0, headIndex + 1) : ordered;
  const lastKeptSeq = kept.reduce((max, row) => (row.seq > max ? row.seq : max), 0);
  const snapshotPriorSource = changed && ordered.length === 0 && currentSource.length > 0;
  return {
    dropFromMessageId: nextAfterHead?.userMessageId ?? null,
    dropVersionIds: later.map((row) => row.id),
    snapshotPriorSource,
    commitSource: changed,
    nextSeq: changed ? (snapshotPriorSource ? lastKeptSeq + 2 : lastKeptSeq + 1) : lastKeptSeq,
  };
}

export function versionLabel(
  userMessageContent: string | null | undefined,
  emptyLabel = PREVIOUS_PAGE_LABEL,
): string {
  if (userMessageContent == null) return emptyLabel;
  const label = userMessageContent.replace(/\s+/g, " ").trim();
  if (!label) return emptyLabel;
  if (label.length <= VERSION_LABEL_MAX) return label;
  return `${label.slice(0, VERSION_LABEL_MAX - 1)}…`;
}

export function toVersionSummaries(
  versions: AppVersionRow[],
  messages: AppMessage[],
  headVersionId: string | null,
  emptyLabel = PREVIOUS_PAGE_LABEL,
): AppVersionSummary[] {
  const byId = new Map(messages.map((message) => [message.id, message]));
  return [...versions]
    .sort((a, b) => a.seq - b.seq)
    .map((row) => {
      const user = row.userMessageId ? byId.get(row.userMessageId) : null;
      return {
        id: row.id,
        seq: row.seq,
        createdAt: row.createdAt,
        label: versionLabel(user?.content ?? null, emptyLabel),
        current: row.id === headVersionId,
      };
    });
}

export function interfacePageForModel(record: AppRecord): {
  source: string;
  compiled: string;
  html: string;
  css: string;
  js: string;
  inputSchema: string;
} {
  return {
    source: record.source,
    compiled: record.compiled,
    html: record.html,
    css: record.css,
    js: record.js,
    inputSchema: record.inputSchema,
  };
}
