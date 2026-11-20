export const DATABASE_PROPOSAL = "database";

export type DatabaseProposalView = {
  name: string;
  instructions: string;
  statement: string;
  calls: { name: string; statement: string }[];
  agentId?: string;
};

/** The stored proposal, for the builder chat. */
export function readDatabaseProposal(text: string): DatabaseProposalView | null {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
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
  if (!content || typeof content !== "object" || Array.isArray(content)) return null;
  const body = content as Record<string, unknown>;
  if (typeof body.name !== "string" || typeof body.instructions !== "string" || typeof body.statement !== "string") {
    return null;
  }
  if (!Array.isArray(body.calls)) return null;
  const calls: { name: string; statement: string }[] = [];
  for (const item of body.calls) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const call = item as Record<string, unknown>;
    if (typeof call.name !== "string" || typeof call.statement !== "string") return null;
    calls.push({ name: call.name, statement: call.statement });
  }
  const agentId =
    typeof body.agentId === "string" && /^[A-Za-z0-9-]{1,80}$/.test(body.agentId.trim())
      ? body.agentId.trim()
      : undefined;
  return {
    name: body.name,
    instructions: body.instructions,
    statement: body.statement,
    calls,
    ...(agentId ? { agentId } : {}),
  };
}
