const MAX_CHOICES = 200;
const CALL_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export type AgentGrantInput = {
  id: string;
  /** When true, the caller may ask this agent in plain language (a model turn). */
  plainLanguage: boolean;
  calls: string[];
  /** Enabled file calls. Omitted when the client sends none. */
  fileCalls?: string[];
};

export function readChoiceKeys(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_CHOICES) return null;
  const keys: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const key = item.trim();
    if (!key || key.length > 80) return null;
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

/**
 * Agents with an explicit plain-language flag and nested database-call grants.
 * A missing plainLanguage field means true (older clients treated presence as a turn grant).
 * Rejects duplicates, empty grants, and bad names.
 */
export function readAgentGrants(value: unknown): AgentGrantInput[] | null {
  if (!Array.isArray(value) || value.length > MAX_CHOICES) return null;
  const agents: AgentGrantInput[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const body = item as { id?: unknown; plainLanguage?: unknown; calls?: unknown; fileCalls?: unknown };
    if (typeof body.id !== "string") return null;
    const id = body.id.trim();
    if (!id || id.length > 80 || seen.has(id)) return null;
    const calls = readCallNames(body.calls);
    if (!calls) return null;
    const fileCalls = readFileCallNames(body.fileCalls);
    if (!fileCalls) return null;
    const plainLanguage =
      body.plainLanguage === undefined ? true : body.plainLanguage === true
        ? true
        : body.plainLanguage === false
          ? false
          : null;
    if (plainLanguage === null) return null;
    if (!plainLanguage && calls.length === 0 && fileCalls.length === 0) return null;
    seen.add(id);
    agents.push({ id, plainLanguage, calls, ...(fileCalls.length > 0 ? { fileCalls } : {}) });
  }
  return agents;
}

function readFileCallNames(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_CHOICES) return null;
  const names: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const name = item.trim();
    if (!CALL_NAME.test(name) || names.includes(name)) return null;
    names.push(name);
  }
  return names;
}

function readCallNames(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_CHOICES) return null;
  const names: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const name = item.trim();
    if (name !== "" && !CALL_NAME.test(name)) return null;
    if (names.includes(name)) return null;
    names.push(name);
  }
  return names;
}
