import { userIsAdmin } from "../auth/auth.ts";
import { listJobs, readWorkflow, type WorkflowJobRecord } from "./store.ts";

export type WorkflowActivityItem = {
  id: string;
  name: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  jobs: number;
  errors: number;
  running: boolean;
  lastAt: string;
};

export type WorkflowActivityDetail = {
  workflow: { id: string; name: string; ownerId: string; ownerEmail: string; ownerName: string };
  jobs: ReturnType<typeof activityJob>[];
};

export async function listWorkflowActivity(
  env: Env,
  ownerId: string,
  includeOwners: boolean,
): Promise<{ owners: { id: string; email: string; name: string }[]; workflows: WorkflowActivityItem[] }> {
  const owners = includeOwners
    ? (
        await env.DB.prepare(
          `SELECT DISTINCT u.id, u.email, u.name
           FROM workflows w
           JOIN users u ON u.id = w.owner_id
           JOIN workflow_jobs j ON j.workflow_id = w.id
           ORDER BY u.email`,
        ).all<{ id: string; email: string; name: string }>()
      ).results
    : [];
  const result = await env.DB.prepare(
    `SELECT w.id AS id, w.name AS workflow_name, w.owner_id AS owner_id, u.email AS email, u.name AS owner_name,
            COUNT(j.id) AS jobs,
            SUM(CASE WHEN j.status = 'error' THEN 1 ELSE 0 END) AS errors,
            SUM(CASE WHEN j.status = 'running' THEN 1 ELSE 0 END) AS running,
            MAX(j.created_at) AS last_at
     FROM workflows w
     JOIN users u ON u.id = w.owner_id
     JOIN workflow_jobs j ON j.workflow_id = w.id
     WHERE (? = '' OR w.owner_id = ?)
     GROUP BY w.id
     ORDER BY w.created_at`,
  )
    .bind(ownerId, ownerId)
    .all<{
      id: string;
      workflow_name: string;
      owner_id: string;
      email: string;
      owner_name: string;
      jobs: number;
      errors: number | null;
      running: number | null;
      last_at: string;
    }>();
  return {
    owners,
    workflows: result.results.map((row) => ({
      id: row.id,
      name: row.workflow_name,
      ownerId: row.owner_id,
      ownerEmail: row.email,
      ownerName: row.owner_name,
      jobs: row.jobs,
      errors: row.errors ?? 0,
      running: (row.running ?? 0) > 0,
      lastAt: row.last_at,
    })),
  };
}

export async function readWorkflowActivity(
  env: Env,
  workflowId: string,
  ownerId: string,
): Promise<WorkflowActivityDetail | null> {
  const workflow = await readWorkflow(env, workflowId);
  if (!workflow) return null;
  if (ownerId && workflow.ownerId !== ownerId) return null;
  const owner = await env.DB.prepare("SELECT email, name FROM users WHERE id = ?")
    .bind(workflow.ownerId)
    .first<{ email: string; name: string }>();
  const jobs = await listJobs(env, workflowId, 50);
  return {
    workflow: {
      id: workflow.id,
      name: workflow.name,
      ownerId: workflow.ownerId,
      ownerEmail: owner?.email ?? "",
      ownerName: owner?.name ?? "",
    },
    jobs: jobs.map(activityJob),
  };
}

export function activityOwnerId(env: Env, user: { id: string; email: string }, requested: string): { admin: boolean; ownerId: string } {
  const admin = userIsAdmin(env, user.email);
  return { admin, ownerId: admin ? (requested === "all" ? "" : requested) : user.id };
}

function activityJob(job: WorkflowJobRecord) {
  return {
    id: job.id,
    trigger: job.trigger,
    status: job.status,
    input: job.input,
    output: job.output,
    error: job.error,
    steps: job.steps.map((step) => ({
      id: step.id,
      name: step.name,
      toolKey: step.toolKey,
      ...(step.agentId ? { agentId: step.agentId, callName: step.callName ?? "" } : {}),
      ...(step.workflowId ? { workflowId: step.workflowId } : {}),
      ...(typeof step.foreachItems === "string"
        ? { foreachItems: step.foreachItems, foreachSteps: step.foreachSteps ?? [] }
        : {}),
      status: step.status,
      input: step.input,
      output: step.output,
      error: step.error,
      startedAt: step.startedAt,
      finishedAt: step.finishedAt,
    })),
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  };
}
