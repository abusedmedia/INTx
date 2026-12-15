import { AgentWorkflow } from "agents/workflows";
import type { AgentWorkflowEvent, AgentWorkflowStep } from "agents/workflows";
import type { PlatformAgent } from "./agent";
import { performTurn, saveTurnResult } from "./agent-turn";
import { drainAgentTurnQueue } from "./turn-dispatch";

export type TurnPayload = {
  runId: string;
};

export class TurnWorkflow extends AgentWorkflow<PlatformAgent, TurnPayload> {
  async run(event: AgentWorkflowEvent<TurnPayload>, step: AgentWorkflowStep) {
    const runId = event.payload.runId;
    try {
      const outcome = await step.do(
        "run-turn",
        {
          retries: { limit: 1, delay: "5 seconds", backoff: "constant" },
          timeout: "15 minutes",
        },
        async () => performTurn(this.env, runId),
      );
      await step.do("save-turn", async () => {
        await saveTurnResult(this.env, runId, outcome);
        await this.agent.markRunFinished(runId);
        await drainAgentTurnQueue(this.env, runId);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The run failed.";
      await step.do("save-turn-error", async () => {
        await saveTurnResult(this.env, runId, { ok: false, error: message });
        await this.agent.markRunFinished(runId);
        await drainAgentTurnQueue(this.env, runId);
      });
    }
  }
}
