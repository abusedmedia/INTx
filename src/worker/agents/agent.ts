import { Agent } from "agents";
import {
  chatHasId,
  clearChatRows,
  dropChatFrom,
  ensureChatSchema,
  insertChatRows,
  listChatRows,
  type AgentChatRow,
} from "./agent-chat";
import { parseAgentObjectName } from "./agent-name";
import { readOwnedSchema, runOwnedStatement, type AgentSqlValue, type StoreKind } from "./agent-store";
import { adoptLegacyChat } from "../chat/chat-store";
import { cutAtUserMessage } from "../chat/edit-message.ts";
import { openTurn, recordTurnInput, saveTurnResult, type TurnRequest, type TurnStart } from "./agent-turn";
import { isCron } from "../triggers/cron";

export type AgentState = {
  runningRunId: string | null;
};

export type RunInput = {
  runId: string;
  agentId: string;
  ownerId: string;
  connectorId: string;
  prompt: string;
  trigger: "ui" | "schedule";
};

export { agentObjectName, parseAgentObjectName } from "./agent-name";
export type { TurnRequest, TurnStart } from "./agent-turn";

export class PlatformAgent extends Agent<Env, AgentState> {
  initialState: AgentState = { runningRunId: null };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ensureChatSchema(this.ctx.storage.sql);
    });
  }

  async beginTurn(request: TurnRequest): Promise<TurnStart> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return { started: false, runId: "", reason: "Agent not found." };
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
      skillUserId: request.skillUserId,
      launcherUserId: request.launcherUserId,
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

  async startRun(input: RunInput): Promise<{ started: boolean; reason?: string }> {
    await this.releaseIfFinished();
    if (this.state.runningRunId) {
      return { started: false, reason: "This agent is already running." };
    }
    this.setState({ runningRunId: input.runId });
    try {
      await this.runWorkflow("RUN_WORKFLOW", input);
      return { started: true };
    } catch (error) {
      this.setState({ runningRunId: null });
      const message = error instanceof Error ? error.message : "The run could not start.";
      return { started: false, reason: message };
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
    await adoptLegacyChat(this.env, parsed.agentId, this.ctx.storage.sql);
    return listChatRows(this.ctx.storage.sql);
  }

  async appendChat(row: AgentChatRow): Promise<void> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return;
    await adoptLegacyChat(this.env, parsed.agentId, this.ctx.storage.sql);
    insertChatRows(this.ctx.storage.sql, [row]);
  }

  async writeChat(rows: AgentChatRow[]): Promise<void> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return;
    await adoptLegacyChat(this.env, parsed.agentId, this.ctx.storage.sql);
    insertChatRows(this.ctx.storage.sql, rows);
  }

  async hasChat(id: string): Promise<boolean> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return false;
    await adoptLegacyChat(this.env, parsed.agentId, this.ctx.storage.sql);
    return chatHasId(this.ctx.storage.sql, id);
  }

  /** False when a run is still going, so the conversation stays put. */
  async clearChat(): Promise<boolean> {
    const parsed = parseAgentObjectName(this.name);
    if (!parsed) return false;
    const running = await this.env.DB.prepare(
      "SELECT 1 AS found FROM runs WHERE agent_id = ? AND status = 'running'",
    )
      .bind(parsed.agentId)
      .first<{ found: number }>();
    if (running) return false;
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

  async runStore(kind: StoreKind, statement: string, params: AgentSqlValue[]): Promise<string> {
    return runOwnedStatement(this.ctx.storage.sql, kind, statement, params);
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
