import { listTree, readFile, searchPaths, writeFiles } from "../../tools/artifacts/api.ts";
import { ARTIFACTS_REQUIRED, artifactsEnabled } from "../../tools/artifacts/binding.ts";
import { openAgentRepo } from "../../tools/artifacts/provision.ts";
import { readAgentSharing } from "./agents-db.ts";

export const AGENT_FILES = "agent_files";
export const AGENT_FILES_LABEL = "Agent files";

const OPERATIONS = ["listTree", "readFile", "writeFiles", "search"] as const;

export const AGENT_FILES_TOOL: AiTextGenerationToolLegacyInput = {
  name: AGENT_FILES,
  description:
    "Store and read unstructured files in this agent's repository. operation is listTree, readFile, writeFiles, or search. Use the database tools for tables. The first call creates the repository.",
  parameters: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        description: "listTree, readFile, writeFiles, or search.",
      },
      path: { type: "string", description: "Path inside the repository. Optional for listTree and search." },
      ref: { type: "string", description: "Branch. Defaults to main." },
      query: { type: "string", description: "Path or file name to find. Required for search." },
      message: { type: "string", description: "Commit message. Required for writeFiles." },
      files: {
        type: "array",
        description: "Files to write. Each item has path and content. Required for writeFiles.",
      },
    },
    required: ["operation"],
  },
};

export { filesPrompt } from "./agent-files-prompt.ts";

/** Null when the call is not agent_files. */
export async function runAgentFiles(
  env: Env,
  ownerId: string,
  agentId: string,
  storeUserId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<string | null> {
  if (name !== AGENT_FILES) return null;
  if (!artifactsEnabled(env)) return JSON.stringify({ error: ARTIFACTS_REQUIRED });
  const operation = typeof args.operation === "string" ? args.operation : "";
  if (!OPERATIONS.includes(operation as (typeof OPERATIONS)[number])) {
    return JSON.stringify({ error: "operation is listTree, readFile, writeFiles, or search." });
  }
  const sharing = await readAgentSharing(env, agentId);
  const opened = await openAgentRepo(env, { agentId, sharing, ownerId, storeUserId });
  if ("error" in opened) return JSON.stringify(opened);
  try {
    if (operation === "listTree") return await listTree(env, opened.name, args);
    if (operation === "readFile") return await readFile(env, opened.name, args);
    if (operation === "search") return await searchPaths(env, opened.name, args);
    return await writeFiles(env, opened.name, args);
  } catch (error) {
    const message = error instanceof Error ? error.message : "The file call failed.";
    return JSON.stringify({ error: message.slice(0, 200) });
  }
}
