import { enclosedWidget } from "../../widgets/selection/widget.ts";
import { readAgentDbCallInput, readAgentDbCallsInput, type AgentDbCall } from "../agents/agent-db-call.ts";
import { ownedCreateTableError, ownedSchemaChangeError } from "../agents/agent-store.ts";
import { MAX_AGENT_INSTRUCTIONS } from "../agents/agents-defaults.ts";

const DATABASE_PROPOSAL = "database";
const AGENT_ID = /^[A-Za-z0-9-]{1,80}$/;
const LOOKS_LIKE_DATABASE = /"type"\s*:\s*"database"/;

/** Nested JSON Schema objects — not stringified JSON — so the reply stays valid JSON. */
export const DATABASE_PROPOSAL_EXAMPLE = JSON.stringify({
  type: DATABASE_PROPOSAL,
  content: {
    name: "Places",
    instructions: "what the records are",
    statement: "CREATE TABLE places (id INTEGER PRIMARY KEY, name TEXT)",
    calls: [
      {
        name: "list",
        inputSchema: {
          type: "object",
          properties: {
            after_id: { type: "number", description: "Use 0 for the first page, then the last returned id." },
          },
          required: ["after_id"],
        },
        outputSchema: {
          type: "array",
          items: {
            type: "object",
            properties: { id: { type: "number" }, name: { type: "string" } },
            required: ["id", "name"],
          },
        },
        statement: "SELECT id, name FROM places WHERE id > ? ORDER BY id LIMIT 50",
        params: ["after_id"],
      },
    ],
  },
});

const SCHEMA_OBJECTS =
  "inputSchema and outputSchema are JSON Schema objects nested in the reply. Do not write them as strings, and do not escape their quotes.";

const SCHEMA_FIELD_TYPES =
  'Each schema field type is "string", "number", or "boolean". Use "number" for ids and counts, not "integer".';

/** Shared shape line for agent and app builder prompts. */
export function databaseProposalShapePrompt(options?: { nameHint?: string }): string {
  const nameHint = options?.nameHint ?? "the agent name, at most 80 characters";
  return [
    `The proposal is ${DATABASE_PROPOSAL_EXAMPLE}.`,
    `name is ${nameHint}. instructions describe the records. statement is one CREATE TABLE.`,
    "Each call has name, inputSchema, outputSchema, statement, and params.",
    SCHEMA_OBJECTS,
    SCHEMA_FIELD_TYPES,
    "A call statement is one SELECT, or one INSERT, UPDATE, or DELETE that uses RETURNING.",
  ].join(" ");
}

/** Correction when a turn almost produced a database proposal but the JSON was invalid. */
export function databaseProposalCorrection(text: string): string | null {
  if (!LOOKS_LIKE_DATABASE.test(text)) return null;
  const read = databaseProposalReply(text);
  if (read && "error" in read) return read.error;
  if (read && "reply" in read) return null;
  return `Reply with only the database proposal JSON. ${SCHEMA_OBJECTS}`;
}

export type DatabaseProposal = {
  name: string;
  instructions: string;
  statement: string;
  calls: AgentDbCall[];
  /** When set, Confirm updates this agent instead of creating a new one. */
  agentId?: string;
};

/** A database proposal in a builder reply. An invalid proposal is an error. Anything else is null. */
export function databaseProposalReply(text: string): { reply: string } | { error: string } | null {
  let invalid: string | null = null;
  const reply = enclosedWidget(text, (slice) => {
    const read = readProposalSlice(slice);
    if (!read) return null;
    if ("error" in read) {
      invalid = read.error;
      return null;
    }
    return databaseProposalJson(read.proposal);
  });
  if (reply) return { reply };
  if (invalid) return { error: invalid };
  if (LOOKS_LIKE_DATABASE.test(text)) {
    return { error: `Send a valid database proposal. ${SCHEMA_OBJECTS}` };
  }
  return null;
}

export function proposalFrom(text: string): DatabaseProposal | { error: string } {
  const read = databaseProposalReply(text);
  if (!read) return { error: "That proposal was not found." };
  if ("error" in read) return read;
  const parsed = readProposalSlice(read.reply);
  if (!parsed || "error" in parsed) return { error: "That proposal was not found." };
  return parsed.proposal;
}

function readProposalSlice(slice: string): { proposal: DatabaseProposal } | { error: string } | null {
  const trimmed = slice.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.type !== DATABASE_PROPOSAL) return null;
  const content = record.content;
  if (!content || typeof content !== "object" || Array.isArray(content)) {
    return { error: "Send the database proposal." };
  }
  return readDatabaseProposalContent(content as Record<string, unknown>);
}

/** Validate a database proposal from a plain object (MCP or Confirm). */
export function readDatabaseProposalContent(
  body: Record<string, unknown>,
): { proposal: DatabaseProposal } | { error: string } {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 80) return { error: "Name the agent in 80 characters or fewer." };
  const instructions = typeof body.instructions === "string" ? body.instructions.trim() : "";
  if (!instructions) return { error: "Write instructions for the agent." };
  if (instructions.length > MAX_AGENT_INSTRUCTIONS) {
    return { error: `Keep instructions within ${MAX_AGENT_INSTRUCTIONS} characters.` };
  }
  const agentId =
    body.agentId === undefined || body.agentId === null
      ? undefined
      : typeof body.agentId === "string"
        ? body.agentId.trim()
        : null;
  if (agentId === null || (agentId !== undefined && !AGENT_ID.test(agentId))) {
    return { error: "Name the agent to update." };
  }
  const statement = typeof body.statement === "string" ? body.statement.trim() : "";
  const schemaError = agentId
    ? statement
      ? ownedSchemaChangeError(statement)
      : null
    : ownedCreateTableError(statement);
  if (schemaError) return { error: schemaError };
  if (!Array.isArray(body.calls) || body.calls.length === 0) return { error: "Add a database call." };
  const calls: AgentDbCall[] = [];
  for (const item of body.calls) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { error: "Send the database call." };
    const callBody = item as Record<string, unknown>;
    const read = readAgentDbCallInput({
      ...callBody,
      enabled: true,
      params: Array.isArray(callBody.params) ? callBody.params : [],
    });
    if ("error" in read) return read;
    if (!read.call.name) return { error: "Name each database call." };
    calls.push(read.call);
  }
  const listed = readAgentDbCallsInput({ database: calls });
  if ("error" in listed) return listed;
  if (listed.calls.length === 0) return { error: "Add a database call." };
  return {
    proposal: {
      name,
      instructions,
      statement,
      calls: listed.calls,
      ...(agentId ? { agentId } : {}),
    },
  };
}

function databaseProposalJson(proposal: DatabaseProposal): string {
  return JSON.stringify({
    type: DATABASE_PROPOSAL,
    content: {
      name: proposal.name,
      instructions: proposal.instructions,
      statement: proposal.statement,
      calls: proposal.calls.map((call) => ({
        name: call.name,
        inputSchema: call.inputSchema,
        outputSchema: call.outputSchema,
        statement: call.statement,
        params: call.params,
      })),
      ...(proposal.agentId ? { agentId: proposal.agentId } : {}),
    },
  });
}
