import { sectionsForUser } from "../access/groups-db.ts";
import { userIsAdmin } from "../auth/auth.ts";
import { sharedConnectFromAppOrAgent } from "../../tools/connection.ts";

type Caller = { id: string; email: string };

export async function mayConnectSharedAccount(
  env: Env,
  user: Caller,
  input: { appId: string; agentId: string; returnPath: string },
): Promise<boolean> {
  if (input.appId || input.agentId || sharedConnectFromAppOrAgent(input.returnPath)) return true;
  const admin = userIsAdmin(env, user.email);
  const sections = await sectionsForUser(env, user.id, admin);
  return sections.includes("tools");
}