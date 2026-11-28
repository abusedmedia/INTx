import { bindDbPayload, shapeDbRows, type AgentDbCall } from "./agent-db-call.ts";
import { interactionUserId } from "./agent-sharing.ts";
import { ownedQueryError } from "./agent-store.ts";
import { queryAgentStore, writeAgentStore } from "./agent-stub.ts";
import { readAgentSharing } from "./agents-db.ts";

const MAX_RESULT = 20_000;

/** Runs one database call on the agent's object. Does not start a model turn. */
export async function runAgentDbContract(
  env: Env,
  ownerId: string,
  agentId: string,
  contract: AgentDbCall,
  payload: Record<string, unknown>,
  personId = ownerId,
): Promise<{ result: string } | { error: string }> {
  const bound = bindDbPayload(contract, payload);
  if ("error" in bound) return bound;
  const storeUserId =
    personId && personId !== ownerId
      ? interactionUserId(await readAgentSharing(env, agentId), ownerId, personId)
      : ownerId;
  const write = ownedQueryError(contract.statement, bound.params);
  const queried = write
    ? await writeAgentStore(env, ownerId, agentId, contract.statement, bound.params, storeUserId)
    : await queryAgentStore(env, ownerId, agentId, contract.statement, bound.params, storeUserId);
  if ("error" in queried) return queried;
  const shaped = shapeDbRows(contract.outputSchema, queried.rows);
  if ("error" in shaped) return shaped;
  const result = JSON.stringify(shaped.value);
  if (result.length > MAX_RESULT) return { error: "The result is too long." };
  return { result };
}
