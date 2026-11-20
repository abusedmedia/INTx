import { enclosedWidget } from "../../widgets/selection/widget.ts";
import { readAgentDbCallInput, readAgentDbCallsInput, type AgentDbCall } from "../agents/agent-db-call.ts";
import { ownedCreateTableError, ownedSchemaChangeError } from "../agents/agent-store.ts";
import { MAX_AGENT_INSTRUCTIONS } from "../agents/agents-defaults.ts";

const DATABASE_PROPOSAL = "database";
const AGENT_ID = /^[A-Za-z0-9-]{1,80}$/;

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
  const body = content as Record<string, unknown>;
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
