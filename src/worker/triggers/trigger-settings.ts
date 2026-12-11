import { syncAgentSchedule } from "./schedule-sync";
import { readTriggers, writeScheduleColumns, writeTriggers } from "./triggers-db";
import { readTriggerInput, type TriggerInput, type TriggerSettings } from "./triggers";

export type SaveTriggersResult =
  | { triggers: TriggerSettings; apiToken?: string }
  | { error: string; apiToken?: string; triggers?: TriggerSettings };

export async function saveAndSyncTriggers(
  env: Env,
  ownerId: string,
  agentId: string,
  raw: TriggerInput,
): Promise<SaveTriggersResult> {
  const read = readTriggerInput(raw);
  if ("error" in read) return { error: read.error };
  const input = read.input;

  const before = await readTriggers(env, agentId);
  const saved = await writeTriggers(env, agentId, input);
  const scheduleChanged =
    before.scheduleEnabled !== input.scheduleEnabled || before.scheduleCron !== input.scheduleCron;
  if (!scheduleChanged) return saved;

  try {
    await syncAgentSchedule(
      env,
      ownerId,
      agentId,
      input.scheduleEnabled ? input.scheduleCron : null,
    );
  } catch (error) {
    await writeScheduleColumns(env, agentId, before.scheduleEnabled, before.scheduleCron);
    const message = error instanceof Error ? error.message : "The schedule could not be saved.";
    return {
      error: message,
      ...(saved.apiToken ? { apiToken: saved.apiToken } : {}),
      triggers: await readTriggers(env, agentId),
    };
  }

  return saved;
}

/** Turning triggers off when an agent is archived also clears its schedule binding. */
export async function disableTriggersForArchivedAgent(
  env: Env,
  ownerId: string,
  agentId: string,
): Promise<void> {
  const current = await readTriggers(env, agentId);
  if (
    !current.scheduleEnabled &&
    !current.apiEnabled &&
    !current.webhookEnabled &&
    !current.mcpEnabled
  ) {
    return;
  }
  await saveAndSyncTriggers(env, ownerId, agentId, {
    scheduleEnabled: false,
    scheduleCron: current.scheduleCron,
    scheduleInput: current.scheduleInput,
    apiEnabled: false,
    apiResponseSchema: current.apiResponseSchema,
    webhookEnabled: false,
    webhookUrl: current.webhookUrl,
    mcpEnabled: false,
  });
}
