import { Agent } from "agents";
import {
  chatHasId,
  clearChatRows,
  dropChatFrom,
  ensureChatSchema,
  skipLegacyChatImport,
  insertChatRows,
  listChatPage,
  listChatRows,
  readChatRow,
  type AgentChatRow,
} from "./agent-chat";
import {
  insertDocuments,
  listDocumentMetaForMessages,
  listDocumentsForMessages,
  readDocumentBody,
  readDocumentSlice,
  writeDocumentRows,
  type AgentDocumentRow,
  type ChatDocumentMeta,
  type DocumentDraft,
} from "./agent-documents.ts";
import { parseAgentObjectName } from "./agent-name";
import {
  applyMissingSchema,
  ownedCreateStatements,
  planOwnedSchema,
  readOwnedSchema,
  readOwnedSchemaRows,
  readOwnedTables,
  runOwnedQuery,
  runOwnedReturning,
  runOwnedStatement,
  type AgentSqlValue,
  type OwnedTable,
  type StoreKind,
  type StoreSql,
} from "./agent-store";
import { adoptLegacyChat } from "../chat/chat-store";
import { cutAtUserMessage } from "../chat/edit-message.ts";
import { openTurn, recordTurnInput, saveTurnResult, type TurnRequest, type TurnStart } from "./agent-turn";
import { isCron } from "../triggers/cron";

function schemaName(statement: string): string {
  const match = statement.match(
    /^\s*create\s+(?:unique\s+)?(?:table|index|trigger)\s+(?:if\s+not\s+exists\s+)?(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][\w]*))/i,
  );
  return match?.[1] || match?.[2] || match?.[3] || match?.[4] || "";
}

function skipSharedHistory(name: string, sql: StoreSql): void {
  const parsed = parseAgentObjectName(name);
  if (parsed && parsed.userId !== parsed.ownerId) skipLegacyChatImport(sql);
}

export type AgentState = {
  runningRunId: string | null;
};

export { agentObjectName, parseAgentObjectName } from "./agent-name";
export type { TurnRequest, TurnStart } from "./agent-turn";

export class PlatformAgent extends Agent<Env, AgentState> {
  initialState: AgentState = { runningRunId: null };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ensureChatSchema(this.ctx.storage.sql);
      skipSharedHistory(this.name, this.ctx.storage.sql);
    });
  }

  async beginTurn(request: TurnRequest): Promise<TurnStart> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return { started: false, runId: "", reason: "Agent not found." };
    skipSharedHistory(this.name, this.ctx.storage.sql);
    await this.releaseIfFinished();
    if (this.state.runningRunId) {
      return {
        started: false,
        runId: this.state.runningRunId,
        reason: "This agent is already running.",
      };
    }

    const replaceMessageId = request.trigger === "chat" ? request.replaceMessageId?.trim() ?? "" : "";
    if (replaceMessageId) {
      await adoptLegacyChat(this.env, parsed.agentId, this.ctx.storage.sql);
      const cut = cutAtUserMessage(listChatRows(this.ctx.storage.sql), replaceMessageId);
      if ("error" in cut) return { started: false, runId: "", reason: cut.error };
    }

    const opened = await openTurn(this.env, {
      ownerId: parsed.ownerId,
      agentId: parsed.agentId,
      trigger: request.trigger,
      input: request.input,
      visited: request.visited,
      chatUserId: request.chatUserId,
      launcherUserId: request.launcherUserId,
      allowEmptyInput: Boolean(request.documents && request.documents.length > 0),
      scheduleTest: request.scheduleTest,
    });
    if (!opened.ok) {
      return {
        started: false,
        runId: "",
        ...(opened.reason ? { reason: opened.reason } : {}),
        ...(opened.skipped ? { skipped: true } : {}),
      };
    }

    this.setState({ runningRunId: opened.runId });
    try {
      if (replaceMessageId) {
        const dropped = dropChatFrom(this.ctx.storage.sql, replaceMessageId);
        if ("error" in dropped) {
          await saveTurnResult(this.env, opened.runId, { ok: false, error: dropped.error }, this.ctx.storage.sql);
          this.setState({ runningRunId: null });
          return { started: false, runId: opened.runId, reason: dropped.error };
        }
      }
      await recordTurnInput(
        this.env,
        parsed.agentId,
        request.trigger,
        opened.runId,
        opened.input,
        this.ctx.storage.sql,
        request.documents,
      );
      await this.runWorkflow("AGENT_TURN", { runId: opened.runId }, { id: opened.runId });
      return { started: true, runId: opened.runId };
    } catch (error) {
      const message = error instanceof Error ? error.message : "The run could not start.";
      await saveTurnResult(this.env, opened.runId, { ok: false, error: message }, this.ctx.storage.sql);
      this.setState({ runningRunId: null });
      return { started: false, runId: opened.runId, reason: message };
    }
  }

  async onSchedule(): Promise<void> {
    await this.beginTurn({ trigger: "schedule", input: "", visited: [] });
  }

  async replaceSchedule(cron: string): Promise<{ cron: string }> {
    if (!isCron(cron)) throw new Error("Use a five-field cron expression in UTC.");
    const existing = await this.listSchedules();
    for (const schedule of existing) {
      await this.cancelSchedule(schedule.id);
    }
    await this.schedule(cron, "onSchedule", {});
    return { cron };
  }

  async clearSchedule(): Promise<void> {
    const existing = await this.listSchedules();
    for (const schedule of existing) {
      await this.cancelSchedule(schedule.id);
    }
  }

  async currentSchedule(): Promise<{ cron: string } | null> {
    const schedules = await this.listSchedules();
    const cron = schedules.find((schedule) => schedule.type === "cron");
    if (!cron || cron.type !== "cron") return null;
    return { cron: cron.cron };
  }

  async markRunFinished(runId: string): Promise<void> {
    if (this.state.runningRunId === runId) this.setState({ runningRunId: null });
  }

  async ensureChat(): Promise<void> {
    ensureChatSchema(this.ctx.storage.sql);
  }

  async listChat(): Promise<AgentChatRow[]> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return [];
    skipSharedHistory(this.name, this.ctx.storage.sql);
    await adoptLegacyChat(this.env, parsed.agentId, this.ctx.storage.sql);
    return listChatRows(this.ctx.storage.sql);
  }

  async listChatPage(options: {
    limit: number;
    beforeId?: string;
  }): Promise<{ rows: AgentChatRow[]; hasMore: boolean } | { error: string }> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return { rows: [], hasMore: false };
    skipSharedHistory(this.name, this.ctx.storage.sql);
    await adoptLegacyChat(this.env, parsed.agentId, this.ctx.storage.sql);
    return listChatPage(this.ctx.storage.sql, options);
  }

  async appendChat(row: AgentChatRow): Promise<void> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return;
    skipSharedHistory(this.name, this.ctx.storage.sql);
    await adoptLegacyChat(this.env, parsed.agentId, this.ctx.storage.sql);
    insertChatRows(this.ctx.storage.sql, [row]);
  }

  async writeChat(rows: AgentChatRow[]): Promise<void> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return;
    skipSharedHistory(this.name, this.ctx.storage.sql);
    await adoptLegacyChat(this.env, parsed.agentId, this.ctx.storage.sql);
    insertChatRows(this.ctx.storage.sql, rows);
  }

  async hasChat(id: string): Promise<boolean> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return false;
    skipSharedHistory(this.name, this.ctx.storage.sql);
    await adoptLegacyChat(this.env, parsed.agentId, this.ctx.storage.sql);
    return chatHasId(this.ctx.storage.sql, id);
  }

  async readChat(id: string): Promise<AgentChatRow | null> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return null;
    skipSharedHistory(this.name, this.ctx.storage.sql);
    await adoptLegacyChat(this.env, parsed.agentId, this.ctx.storage.sql);
    return readChatRow(this.ctx.storage.sql, id);
  }

  /** False when a run is still going, so the conversation stays put. */
  async clearChat(): Promise<boolean> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return false;
    await this.releaseIfFinished();
    if (this.state.runningRunId) return false;
    clearChatRows(this.ctx.storage.sql);
    return true;
  }

  async discardStore(): Promise<void> {
    try {
      await this.clearSchedule();
    } catch {
      // A new object has no schedule.
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  async readStoreSchema(): Promise<string> {
    return readOwnedSchema(this.ctx.storage.sql);
  }

  async readStoreCreates(): Promise<string[]> {
    return ownedCreateStatements(this.ctx.storage.sql);
  }

  async applyMissingSchema(statements: string[]): Promise<void> {
    applyMissingSchema(this.ctx.storage.sql, statements);
  }

  /** Adds missing custom tables. A different shape is left as it is. Chat and rows stay. */
  async promoteOwnedSchema(statements: string[]): Promise<{ created: string[]; mismatched: string[] }> {
    const plan = planOwnedSchema(readOwnedSchemaRows(this.ctx.storage.sql), statements);
    applyMissingSchema(this.ctx.storage.sql, plan.create);
    return {
      created: plan.create.map((statement) => schemaName(statement)).filter((name) => name.length > 0),
      mismatched: plan.mismatch,
    };
  }

  async readStoreTables(): Promise<OwnedTable[]> {
    return readOwnedTables(this.ctx.storage.sql);
  }

  async runStore(kind: StoreKind, statement: string, params: AgentSqlValue[]): Promise<string> {
    return runOwnedStatement(this.ctx.storage.sql, kind, statement, params);
  }

  async queryStore(statement: string, params: AgentSqlValue[]): Promise<string> {
    return runOwnedQuery(this.ctx.storage.sql, statement, params);
  }

  async returningStore(statement: string, params: AgentSqlValue[]): Promise<string> {
    return runOwnedReturning(this.ctx.storage.sql, statement, params);
  }

  async listDocumentMeta(messageIds: string[]): Promise<Record<string, ChatDocumentMeta[]>> {
    const grouped = listDocumentMetaForMessages(this.ctx.storage.sql, messageIds);
    return Object.fromEntries(grouped.entries());
  }

  async listDocuments(messageIds: string[]): Promise<AgentDocumentRow[]> {
    return listDocumentsForMessages(this.ctx.storage.sql, messageIds);
  }

  async writeDocuments(rows: AgentDocumentRow[]): Promise<void> {
    writeDocumentRows(this.ctx.storage.sql, rows);
  }

  async appendDocuments(messageId: string, drafts: DocumentDraft[]): Promise<ChatDocumentMeta[]> {
    return insertDocuments(this.ctx.storage.sql, messageId, drafts);
  }

  async readDocument(documentId: string): Promise<AgentDocumentRow | null> {
    return readDocumentBody(this.ctx.storage.sql, documentId);
  }

  async readDocumentSlice(documentId: string, offset: number): Promise<string> {
    return readDocumentSlice(this.ctx.storage.sql, documentId, offset);
  }

  private async releaseIfFinished(): Promise<void> {
    const runId = this.state.runningRunId;
    if (!runId) return;
    const row = await this.env.DB.prepare("SELECT status FROM runs WHERE id = ?")
      .bind(runId)
      .first<{ status: string }>();
    if (!row || row.status !== "running") this.setState({ runningRunId: null });
  }
}
