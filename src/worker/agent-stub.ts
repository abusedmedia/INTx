import { getAgentByName } from "agents";
import { agentObjectName } from "./agent-name";
import type { TurnRequest, TurnStart } from "./agent-turn";
import type { PlatformAgent } from "./agent";

export async function startAgentTurn(
  env: Env,
  ownerId: string,
  agentId: string,
  request: TurnRequest,
): Promise<TurnStart> {
  const stub = await getAgentByName<Env, PlatformAgent>(
    env.PLATFORM_AGENT,
    agentObjectName(ownerId, agentId),
  );
  return stub.beginTurn(request);
}
