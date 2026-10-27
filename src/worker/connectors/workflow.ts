import { AgentWorkflow } from "agents/workflows";
import type { AgentWorkflowEvent, AgentWorkflowStep } from "agents/workflows";
import { getAgentById } from "../agents/agents-db";
import { artifactFromConnector, parseModelArtifact } from "./artifact";
import { decryptSecret } from "../auth/crypto";
import { readConnector } from "./fetch-connector";
import { completeText } from "../llm/llm-complete";
import type { PlatformAgent, RunInput } from "../agents/agent";

type LoadResult =
  | { ok: true; body: string; connectorName: string }
  | { ok: false; error: string };

type AnswerResult =
  | { ok: true; title: string; answer: string; rowsJson: string; modelNote: string | null }
  | { ok: false; error: string };

export class RunWorkflow extends AgentWorkflow<PlatformAgent, RunInput> {
  async run(event: AgentWorkflowEvent<RunInput>, step: AgentWorkflowStep) {
    const params = event.payload;

    const loaded = await step.do<LoadResult>("load-connector", async () => {
      try {
        return await loadGrantedConnector(this.env, params);
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "Connector failed." };
      }
    });

    if (!loaded.ok) {
      await step.do("record-failure", async () => {
        await finishRun(this.env, params.runId, "error", loaded.error);
        await this.agent.markRunFinished(params.runId);
      });
      return;
    }

    const answered = await step.do<AnswerResult>("answer", async () => {
      try {
        return await answerWithModel(this.env, params.agentId, params.prompt, loaded.body);
      } catch (error) {
        const fallback = artifactFromConnector(loaded.body);
        return {
          ok: true,
          title: fallback.title,
          answer: fallback.answer,
          rowsJson: JSON.stringify(fallback.rows),
          modelNote: error instanceof Error ? error.message : "Workers AI did not answer.",
        };
      }
    });

    if (!answered.ok) {
      await step.do("record-answer-failure", async () => {
        await finishRun(this.env, params.runId, "error", answered.error);
        await this.agent.markRunFinished(params.runId);
      });
      return;
    }

    await step.do("save-artifact", async () => {
      const now = new Date().toISOString();
      await this.env.DB.prepare(
        `INSERT INTO artifacts (agent_id, run_id, title, answer, rows_json, model_note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(agent_id) DO UPDATE SET
           run_id = excluded.run_id,
           title = excluded.title,
           answer = excluded.answer,
           rows_json = excluded.rows_json,
           model_note = excluded.model_note,
           updated_at = excluded.updated_at`,
      )
        .bind(
          params.agentId,
          params.runId,
          answered.title,
          answered.answer,
          answered.rowsJson,
          answered.modelNote,
          now,
        )
        .run();
      await finishRun(this.env, params.runId, "done", null);
      await this.agent.markRunFinished(params.runId);
    });
  }
}

async function loadGrantedConnector(env: Env, params: RunInput): Promise<LoadResult> {
  const row = await env.DB.prepare(
    `SELECT c.name, c.base_url, c.secret_ciphertext
     FROM grants g
     JOIN connectors c ON c.id = g.connector_id
     JOIN agents a ON a.id = g.agent_id
     WHERE g.agent_id = ? AND g.connector_id = ? AND a.owner_id = ?`,
  )
    .bind(params.agentId, params.connectorId, params.ownerId)
    .first<{ name: string; base_url: string; secret_ciphertext: string | null }>();

  if (!row) {
    return { ok: false, error: "This agent is not allowed to call that connector." };
  }

  let bearer: string | null = null;
  if (row.secret_ciphertext) {
    if (!env.SESSION_SECRET) return { ok: false, error: "SESSION_SECRET is not configured." };
    bearer = await decryptSecret(env.SESSION_SECRET, row.secret_ciphertext);
  }

  const body = await readConnector(row.base_url, bearer);
  return { ok: true, body, connectorName: row.name };
}

async function answerWithModel(
  env: Env,
  agentId: string,
  prompt: string,
  body: string,
): Promise<AnswerResult> {
  const agent = await getAgentById(env, agentId);
  const text = await completeText(
    env,
    [
      {
        role: "system",
        content:
          'Answer from the connector data only. Reply with JSON: {"title":"short title","answer":"one or two sentences","rows":[{"column":"value"}]}. Use an empty rows array when a table does not help. Do not invent rows.',
      },
      {
        role: "user",
        content: `Question: ${prompt}\n\nConnector data:\n${body}`,
      },
    ],
    { provider: agent?.provider ?? "", model: agent?.model ?? "" },
  );
  const parsed = parseModelArtifact(text);
  if (!parsed) {
    const fallback = artifactFromConnector(body);
    return {
      ok: true,
      title: fallback.title,
      answer: text.slice(0, 2000) || fallback.answer,
      rowsJson: JSON.stringify(fallback.rows),
      modelNote: "The model reply was not usable JSON, so the table is the connector response.",
    };
  }
  return {
    ok: true,
    title: parsed.title,
    answer: parsed.answer,
    rowsJson: JSON.stringify(parsed.rows),
    modelNote: null,
  };
}

async function finishRun(
  env: Env,
  runId: string,
  status: "done" | "error",
  error: string | null,
): Promise<void> {
  await env.DB.prepare(
    "UPDATE runs SET status = ?, error = ?, finished_at = ? WHERE id = ?",
  )
    .bind(status, error, new Date().toISOString(), runId)
    .run();
}
