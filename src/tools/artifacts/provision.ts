import type { ToolSettingValue } from "../types.ts";
import { ARTIFACTS_REQUIRED, artifactsBinding } from "./binding.ts";
import { agentRepoName, artifactsCode, isRepoName, personAgentRepoName, personRepoName } from "./paths.ts";

export type ArtifactsSettings = {
  sharing: "shared" | "personal";
  access: "read_write" | "read_only";
  repoName: string;
  importUrl: string;
};

export function readArtifactsSettings(values: Record<string, ToolSettingValue> | undefined): ArtifactsSettings {
  return {
    sharing: values?.sharing === "personal" ? "personal" : "shared",
    access: values?.access === "read only" || values?.access === "read_only" ? "read_only" : "read_write",
    repoName: typeof values?.repoName === "string" ? values.repoName.trim() : "",
    importUrl: typeof values?.importUrl === "string" ? values.importUrl.trim() : "",
  };
}

async function disposeRepo(repo: object): Promise<void> {
  const symbols = Symbol as unknown as { asyncDispose?: symbol; dispose?: symbol };
  const asyncDispose = symbols.asyncDispose ? (repo as Record<symbol, unknown>)[symbols.asyncDispose] : undefined;
  const dispose = symbols.dispose ? (repo as Record<symbol, unknown>)[symbols.dispose] : undefined;
  try {
    if (typeof asyncDispose === "function") await (asyncDispose as () => Promise<void>).call(repo);
    else if (typeof dispose === "function") (dispose as () => void).call(repo);
  } catch {
    // Releasing the handle is best effort.
  }
}

function inProgress(code: string): boolean {
  return code === "CREATE_IN_PROGRESS" || code === "IMPORT_IN_PROGRESS" || code === "FORK_IN_PROGRESS";
}

export async function ensureArtifactsRepo(
  env: object,
  name: string,
  readOnly: boolean,
): Promise<{ ok: true } | { error: string }> {
  const artifacts = artifactsBinding(env);
  if (!artifacts) return { error: ARTIFACTS_REQUIRED };
  if (!isRepoName(name)) return { error: "The repository name is not valid." };
  try {
    const repo = await artifacts.get(name);
    try {
      await repo.info();
      return { ok: true };
    } finally {
      await disposeRepo(repo);
    }
  } catch (error) {
    const code = artifactsCode(error);
    if (code !== "NOT_FOUND") {
      if (inProgress(code)) return { error: "The repository is still being created." };
      return { error: "The repository could not be opened." };
    }
  }
  try {
    await artifacts.create(name, {
      readOnly,
      description: "INTx repository",
      setDefaultBranch: "main",
    });
    return { ok: true };
  } catch (error) {
    if (artifactsCode(error) === "ALREADY_EXISTS") return { ok: true };
    if (inProgress(artifactsCode(error))) return { error: "The repository is still being created." };
    return { error: "The repository could not be created." };
  }
}

export async function ensurePersonRepo(
  env: object,
  base: string,
  personName: string,
  readOnly: boolean,
): Promise<{ ok: true } | { error: string }> {
  const artifacts = artifactsBinding(env);
  if (!artifacts) return { error: ARTIFACTS_REQUIRED };
  try {
    const repo = await artifacts.get(personName);
    try {
      await repo.info();
      return { ok: true };
    } finally {
      await disposeRepo(repo);
    }
  } catch (error) {
    const code = artifactsCode(error);
    if (code !== "NOT_FOUND") {
      if (inProgress(code)) return { error: "The repository is still being created." };
      return { error: "The repository could not be opened." };
    }
  }
  const shared = await ensureArtifactsRepo(env, base, false);
  if ("error" in shared) return shared;
  try {
    const repo = await artifacts.get(base);
    try {
      await repo.fork(personName, {
        readOnly,
        defaultBranchOnly: true,
        description: "INTx personal repository",
      });
      return { ok: true };
    } finally {
      await disposeRepo(repo);
    }
  } catch (error) {
    if (artifactsCode(error) === "ALREADY_EXISTS") return { ok: true };
    if (inProgress(artifactsCode(error))) return { error: "The repository is still being created." };
  }
  return ensureArtifactsRepo(env, personName, readOnly);
}

/**
 * Shared agent repository, or an empty personal repository when this person is not the owner.
 * Personal repositories are created with artifacts.create. They are not forks.
 */
export async function openAgentRepo(
  env: object,
  options: {
    agentId: string;
    sharing: "shared" | "personal";
    ownerId: string;
    storeUserId: string;
  },
): Promise<{ name: string } | { error: string }> {
  const base = agentRepoName(options.agentId);
  if ("error" in base) return base;
  const personal =
    options.sharing === "personal" &&
    Boolean(options.storeUserId) &&
    options.storeUserId !== options.ownerId;
  if (!personal) {
    const ensured = await ensureArtifactsRepo(env, base.name, false);
    if ("error" in ensured) return ensured;
    return { name: base.name };
  }
  const person = personAgentRepoName(options.agentId, options.storeUserId);
  if ("error" in person) return person;
  const ensured = await ensureArtifactsRepo(env, person.name, false);
  if ("error" in ensured) return ensured;
  return person;
}

export async function openInstanceRepo(
  env: object,
  settings: ArtifactsSettings,
  userId: string | undefined,
): Promise<{ name: string } | { error: string }> {
  if (!isRepoName(settings.repoName)) return { error: "The repository is not ready." };
  const readOnly = settings.access === "read_only";
  if (settings.sharing === "shared") {
    const ensured = await ensureArtifactsRepo(env, settings.repoName, readOnly);
    if ("error" in ensured) return ensured;
    return { name: settings.repoName };
  }
  const person = personRepoName(settings.repoName, userId ?? "");
  if ("error" in person) return person;
  const ensured = await ensurePersonRepo(env, settings.repoName, person.name, readOnly);
  if ("error" in ensured) return ensured;
  return person;
}

export async function withArtifactsRepo<T>(
  env: object,
  name: string,
  run: (repo: ArtifactsRepo) => Promise<T>,
): Promise<T | { error: string }> {
  const artifacts = artifactsBinding(env);
  if (!artifacts) return { error: ARTIFACTS_REQUIRED };
  let repo: ArtifactsRepo;
  try {
    repo = await artifacts.get(name);
  } catch (error) {
    const code = artifactsCode(error);
    if (inProgress(code)) return { error: "The repository is still being created." };
    if (code === "NOT_FOUND") return { error: "The repository is not ready." };
    return { error: "The repository could not be opened." };
  }
  try {
    return await run(repo);
  } finally {
    await disposeRepo(repo);
  }
}

export async function deleteArtifactsRepo(env: object, name: string): Promise<void> {
  const artifacts = artifactsBinding(env);
  if (!artifacts || !isRepoName(name)) return;
  try {
    await artifacts.delete(name);
  } catch {
    // Already gone.
  }
}

export async function deleteArtifactsRepos(env: object, baseName: string): Promise<void> {
  const artifacts = artifactsBinding(env);
  if (!artifacts || !isRepoName(baseName)) return;
  const names = new Set<string>([baseName]);
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const listed = await artifacts.list({ limit: 100, cursor });
    for (const repo of listed.repos) {
      if (repo.name === baseName || repo.name.startsWith(`${baseName}-`)) names.add(repo.name);
    }
    if (!listed.cursor || listed.cursor === cursor) break;
    cursor = listed.cursor;
  }
  for (const name of names) {
    try {
      await artifacts.delete(name);
    } catch {
      // The tool row still goes away when the repository is already gone.
    }
  }
}
