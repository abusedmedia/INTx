import { DurableObject } from "cloudflare:workers";
import { readRunPhases } from "../activities/runs-db";
import { readAgentTurnConcurrency } from "../settings/deployment";
import { resumeQueuedRun } from "./turn-dispatch";
import { admit, cancel, emptyGate, reconcile, release, type AdmitResult, type GateState } from "./turn-gate";

const ALARM_MS = 60_000;
const OPEN_LIMIT = Number.MAX_SAFE_INTEGER;
const STATE_KEY = "gate";

export class AgentTurnGate extends DurableObject<Env> {
  async admit(runId: string, limit: number): Promise<AdmitResult> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.read();
      const next = admit(state, runId, limit);
      await this.write(next.state);
      await this.arm(next.state);
      return next.result;
    });
  }

  async release(runId: string, limit: number): Promise<{ nextRunId: string | null }> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.read();
      const next = release(state, runId, limit);
      await this.write(next.state);
      await this.arm(next.state);
      return { nextRunId: next.nextRunId };
    });
  }

  async cancel(runId: string, limit: number): Promise<{ nextRunId: string | null }> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.read();
      const next = cancel(state, runId, limit);
      await this.write(next.state);
      await this.arm(next.state);
      return { nextRunId: next.nextRunId };
    });
  }

  async alarm(): Promise<void> {
    const limit = readAgentTurnConcurrency(this.env) ?? OPEN_LIMIT;
    const pending = await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.read();
      const phases = await readRunPhases(this.env, [...state.active, ...state.queue]);
      const reconciled = reconcile(state, phases, limit);
      await this.write(reconciled.state);
      await this.arm(reconciled.state);
      return reconciled.resume;
    });
    let resumeIds = [...pending];
    let guard = 0;
    while (resumeIds.length > 0 && guard < 8) {
      guard += 1;
      const runId = resumeIds.shift();
      if (!runId) break;
      try {
        await resumeQueuedRun(this.env, runId);
      } catch {
        const nextRunId = await this.ctx.blockConcurrencyWhile(async () => {
          const dropped = cancel(await this.read(), runId, limit);
          await this.write(dropped.state);
          await this.arm(dropped.state);
          return dropped.nextRunId;
        });
        if (nextRunId) resumeIds.push(nextRunId);
      }
    }
  }

  private async read(): Promise<GateState> {
    const stored = await this.ctx.storage.get<GateState>(STATE_KEY);
    if (!stored || !Array.isArray(stored.active) || !Array.isArray(stored.queue)) return emptyGate();
    return {
      active: stored.active.filter((id) => typeof id === "string"),
      queue: stored.queue.filter((id) => typeof id === "string"),
    };
  }

  private async write(state: GateState): Promise<void> {
    await this.ctx.storage.put(STATE_KEY, state);
  }

  private async arm(state: GateState): Promise<void> {
    if (state.active.length === 0 && state.queue.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const current = await this.ctx.storage.getAlarm();
    if (current !== null && current > Date.now()) return;
    await this.ctx.storage.setAlarm(Date.now() + ALARM_MS);
  }
}
