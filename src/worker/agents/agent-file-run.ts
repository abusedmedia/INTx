import { listTree, readFile, searchPaths, writeOneFile } from "../../tools/artifacts/api.ts";
import { ARTIFACTS_REQUIRED, artifactsEnabled } from "../../tools/artifacts/binding.ts";
import { openAgentRepo } from "../../tools/artifacts/provision.ts";
import { bindFilePayload, checkFileResult, type AgentFileCall } from "./agent-file-call.ts";
import { interactionUserId } from "./agent-sharing.ts";
import { readAgentSharing } from "./agents-db.ts";

const MAX_RESULT = 20_000;

/** Runs one file call. Does not start a model turn or add a chat message. */
export async function runAgentFileContract(
  env: Env,
  ownerId: string,
  agentId: string,
  contract: AgentFileCall,
  payload: Record<string, unknown>,
  personId = ownerId,
): Promise<{ result: string } | { error: string }> {
  if (!artifactsEnabled(env)) return { error: ARTIFACTS_REQUIRED };
  const bound = bindFilePayload(contract, payload);
  if ("error" in bound) return bound;
  const sharing = await readAgentSharing(env, agentId);
  const storeUserId =
    personId && personId !== ownerId ? interactionUserId(sharing, ownerId, personId) : ownerId;
  const opened = await openAgentRepo(env, { agentId, sharing, ownerId, storeUserId });
  if ("error" in opened) return opened;
  let text = "";
  try {
    if (contract.operation === "listTree") text = await listTree(env, opened.name, bound.args);
    else if (contract.operation === "readFile") text = await readFile(env, opened.name, bound.args);
    else if (contract.operation === "search") text = await searchPaths(env, opened.name, bound.args);
    else text = await writeOneFile(env, opened.name, bound.args);
  } catch (error) {
    const message = error instanceof Error ? error.message : "The file call failed.";
    return { error: message.slice(0, 200) };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { error: "The file call failed." };
  }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && typeof (parsed as { error?: unknown }).error === "string") {
    return { error: (parsed as { error: string }).error };
  }
  const checked = checkFileResult(contract.outputSchema, parsed);
  if ("error" in checked) return checked;
  if (text.length > MAX_RESULT) return { error: "The result is too long." };
  return { result: text };
}
