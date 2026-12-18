import { LLM_PROVIDERS } from "../../llm-providers.ts";
import { builderAccount, sectionAccessError, settingsPageError } from "../access/builder-access.ts";
import {
  listGroupMembers,
  listGroups,
  readGroupEditing,
  readGroupSections,
  readGroupSettingsEditing,
  readGroupSettingsPages,
} from "../access/groups-db.ts";
import { listUsers } from "../access/users-db.ts";
import { listActivityAgents, listActivityLaunchers, listActivityOwners } from "../activities/activities-db.ts";
import { appActivityScope, listAppActivity, listAppActivityOwners } from "../activities/app-accesses-db.ts";
import { listToolActivity } from "../activities/tool-runs-db.ts";
import { readCostOverview } from "../cost/cost-http.ts";
import { readGroupCostLimits } from "../cost/spend.ts";
import { readLlmPublic } from "../llm/llm-config.ts";
import { listWorkflowActivity } from "../workflows/activity.ts";

const TABS = ["agents", "apps", "tools", "workflows"] as const;

export async function listModelsForBuilder(env: Env, userId: string) {
  const closed = await sectionAccessError(env, userId, "models", "read");
  if (closed) return { error: closed };
  const pub = await readLlmPublic(env);
  return {
    providers: [
      ...LLM_PROVIDERS.map((provider) => ({
        id: provider.id,
        label: provider.label,
        secretName: provider.secretEnv,
        secretSet: provider.secretEnv ? pub.apiKeys[provider.id] === true : true,
        models: pub.allowed[provider.id],
      })),
      ...pub.custom.map((provider) => ({
        id: provider.id,
        label: provider.name,
        secretName: provider.secretName,
        secretSet: provider.secretSet,
        models: provider.models,
      })),
    ],
  };
}

export async function listActivitiesForBuilder(env: Env, userId: string, args: Record<string, unknown>) {
  const closed = await sectionAccessError(env, userId, "activities", "read");
  if (closed) return { error: closed };
  const tab = typeof args.tab === "string" ? args.tab : "";
  if (!TABS.includes(tab as (typeof TABS)[number])) {
    return { error: "Choose agents, apps, tools, or workflows." };
  }
  const account = await builderAccount(env, userId);
  if ("error" in account) return account;
  const requested = account.admin && typeof args.ownerId === "string" ? args.ownerId.trim() : "";
  const ownerId = account.admin ? requested : account.id;
  if (tab === "agents") {
    const [owners, launchers, agents] = await Promise.all([
      account.admin ? listActivityOwners(env) : Promise.resolve([]),
      listActivityLaunchers(env, account.admin ? "" : account.id),
      listActivityAgents(env, ownerId, { kind: "all" }),
    ]);
    return { tab, owners, launchers, agents };
  }
  if (tab === "apps") {
    const scope = appActivityScope(account.admin, ownerId, account.id);
    const [owners, apps] = await Promise.all([
      account.admin ? listAppActivityOwners(env) : Promise.resolve([]),
      listAppActivity(env, scope),
    ]);
    return { tab, owners, apps };
  }
  if (tab === "tools") return { tab, tools: await listToolActivity(env) };
  const workflows = await listWorkflowActivity(env, ownerId, account.admin);
  return { tab, ...workflows };
}

export async function listUsersForBuilder(env: Env, userId: string) {
  const closed = await settingsPageError(env, userId, "users");
  if (closed) return { error: closed };
  return { users: await listUsers(env) };
}

export async function listGroupsForBuilder(env: Env, userId: string) {
  const closed = await settingsPageError(env, userId, "groups");
  if (closed) return { error: closed };
  const groups = await listGroups(env);
  return {
    groups: await Promise.all(
      groups.map(async (group) => ({
        ...group,
        members: await listGroupMembers(env, group.id),
        sections: await readGroupSections(env, group.id),
        editing: await readGroupEditing(env, group.id),
        settingsPages: await readGroupSettingsPages(env, group.id),
        settingsEditing: await readGroupSettingsEditing(env, group.id),
      })),
    ),
  };
}

export async function readCostForBuilder(env: Env, userId: string) {
  const closed = await settingsPageError(env, userId, "cost");
  if (closed) return { error: closed };
  const [overview, groups] = await Promise.all([readCostOverview(env), listGroups(env)]);
  return {
    ...overview,
    groups: await Promise.all(
      groups.map(async (group) => ({
        id: group.id,
        name: group.name,
        limits: await readGroupCostLimits(env, group.id),
      })),
    ),
  };
}
