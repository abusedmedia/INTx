import { getAgentByName } from "agents";
import { agentObjectName, type PlatformAgent } from "../agents/agent";

export async function syncAgentSchedule(
  env: Env,
  ownerId: string,
  agentId: string,
  cron: string | null,
): Promise<void> {
  const stub = await getAgentByName<Env, PlatformAgent>(
    env.PLATFORM_AGENT,
    agentObjectName(ownerId, agentId),
  );
  if (cron) await stub.replaceSchedule(cron);
  else await stub.clearSchedule();
}
