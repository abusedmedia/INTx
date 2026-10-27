import { syncAgentSchedule } from "./schedule-sync";
import { loadToolCatalog } from "../tools/tools";
import {
  functionNameConflict,
  readTriggers,
  writeScheduleColumns,
  writeTriggers,
} from "./triggers-db";
import { normalizeTriggerInput, triggerError, type TriggerInput, type TriggerSettings } from "./triggers";

export type SaveTriggersResult =
  | { triggers: TriggerSettings; apiToken?: string }
  | { error: string; apiToken?: string; triggers?: TriggerSettings };

export async function saveAndSyncTriggers(
  env: Env,
  ownerId: string,
  agentId: string,
  raw: TriggerInput,
): Promise<SaveTriggersResult> {
  const input = normalizeTriggerInput(raw);
  const invalid = triggerError(input);
  if (invalid) return { error: invalid };
  if (input.functionEnabled) {
    const conflict = await functionNameConflict(
      env,
      ownerId,
      agentId,
      input.functionName,
      (await loadToolCatalog(env)).tools.map((plugin) => plugin.key),
    );
    if (conflict) return { error: conflict };
  }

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
