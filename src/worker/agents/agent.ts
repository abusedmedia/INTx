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
import { claimQueuedRun, readRun } from "../activities/runs-db";
import { admitTurn, cancelTurnSeat } from "./turn-dispatch";
import {
  commitTurn,
  prepareTurn,
  recordTurnInput,
  saveTurnResult,
  TURN_QUEUE_FULL,
  type TurnRequest,
  type TurnStart,
} from "./agent-turn";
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
  /** Set for the whole start, including the wait on the gate, so a second request cannot pass the lock. */
  private startingRunId: string | null = null;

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
    if (this.startingRunId) {
      return { started: false, runId: this.state.runningRunId ?? "", reason: "This agent is already running." };
    }
    this.startingRunId = "pending";
    try {
      await this.releaseIfFinished();
      if (this.state.runningRunId) {
        return { started: false, runId: this.state.runningRunId, reason: "This agent is already running." };
      }
      return await this.startTurn(parsed, request);
    } finally {
      this.startingRunId = null;
    }
  }

  private async startTurn(
    parsed: { ownerId: string; agentId: string },
    request: TurnRequest,
  ): Promise<TurnStart> {
    const replaceMessageId = request.trigger === "chat" ? request.replaceMessageId?.trim() ?? "" : "";
    if (replaceMessageId) {
      await adoptLegacyChat(this.env, parsed.agentId, this.ctx.storage.sql);
      const cut = cutAtUserMessage(listChatRows(this.ctx.storage.sql), replaceMessageId);
      if ("error" in cut) return { started: false, runId: "", reason: cut.error };
    }

    const prepared = await prepareTurn(this.env, {
      ownerId: parsed.ownerId,
      agentId: parsed.agentId,
      trigger: request.trigger,
      input: request.input,
      visited: request.visited,
      allowEmptyInput: Boolean(request.documents && request.documents.length > 0),
      scheduleTest: request.scheduleTest,
    });
    if (!prepared.ok) {
      return {
        started: false,
        runId: "",
        ...(prepared.reason ? { reason: prepared.reason } : {}),
        ...(prepared.skipped ? { skipped: true } : {}),
      };
    }

    const runId = crypto.randomUUID();
    this.startingRunId = runId;
    let held = false;
    try {
      const admitted = await admitTurn(this.env, runId, request.trigger);
      if (admitted?.kind === "refused") {
        return { started: false, runId: "", reason: TURN_QUEUE_FULL };
      }
      held = admitted !== null;
      const queued = admitted?.kind === "queued";
      this.setState({ runningRunId: runId });
      await commitTurn(this.env, {
        agentId: parsed.agentId,
        trigger: request.trigger,
        input: prepared.input,
        visited: request.visited,
        chatUserId: request.chatUserId,
        launcherUserId: request.launcherUserId,
        runId,
        status: queued ? "queued" : "running",
      });
      if (replaceMessageId) {
        const dropped = dropChatFrom(this.ctx.storage.sql, replaceMessageId);
        if ("error" in dropped) return await this.abandonTurn(runId, dropped.error, held);
      }
      await recordTurnInput(
        this.env,
        parsed.agentId,
        request.trigger,
        runId,
        prepared.input,
        this.ctx.storage.sql,
        request.documents,
      );
      if (queued) return { started: true, queued: true, runId };
      await this.runWorkflow("AGENT_TURN", { runId }, { id: runId });
      return { started: true, runId };
    } catch (error) {
      const message = error instanceof Error ? error.message : "The run could not start.";
      if (this.state.runningRunId === runId) return this.abandonTurn(runId, message, held);
      if (held) await cancelTurnSeat(this.env, runId);
      return { started: false, runId, reason: message };
    }
  }

  /** Starts a turn that was waiting for a deployment slot. Safe to call more than once. */
  async resumeQueuedTurn(runId: string): Promise<TurnStart> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return { started: false, runId, reason: "Agent not found." };
    const run = await readRun(this.env, runId);
    if (!run || run.agentId !== parsed.agentId) return { started: false, runId, reason: "The run was not found." };
    if (run.status === "done" || run.status === "error") return { started: true, runId };
    if (
      (this.state.runningRunId && this.state.runningRunId !== runId) ||
      (this.startingRunId && this.startingRunId !== runId)
    ) {
      return { started: false, runId, reason: "This agent is already running." };
    }
    if (run.status === "queued") {
      const claimed = await claimQueuedRun(this.env, runId);
      if (!claimed) {
        const again = await readRun(this.env, runId);
        if (!again || again.status === "done" || again.status === "error") return { started: true, runId };
        if (again.status !== "running") return { started: false, runId, reason: "The run could not start." };
      }
    } else if (run.status !== "running") {
      return { started: false, runId, reason: "The run could not start." };
    }
    this.setState({ runningRunId: runId });
    try {
      await this.runWorkflow("AGENT_TURN", { runId }, { id: runId });
      return { started: true, runId };
    } catch (error) {
      const message = error instanceof Error ? error.message : "The run could not start.";
      if (/already exists/i.test(message)) return { started: true, runId };
      return { started: false, runId, reason: message };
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

  private async abandonTurn(runId: string, message: string, held: boolean): Promise<TurnStart> {
    await claimQueuedRun(this.env, runId);
    await saveTurnResult(this.env, runId, { ok: false, error: message }, this.ctx.storage.sql);
    if (this.state.runningRunId === runId) this.setState({ runningRunId: null });
    if (held) await cancelTurnSeat(this.env, runId);
    return { started: false, runId, reason: message };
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
    if (!runId || runId === this.startingRunId) return;
    const row = await this.env.DB.prepare("SELECT status FROM runs WHERE id = ?")
      .bind(runId)
      .first<{ status: string }>();
    if (!row || (row.status !== "running" && row.status !== "queued")) this.setState({ runningRunId: null });
  }
}
