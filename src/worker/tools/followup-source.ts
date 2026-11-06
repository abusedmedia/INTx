import { choiceWidgetPrompt } from "../../widgets/registry.ts";
import {
  acceptCraftedCode,
  CRAFTED_COMPATIBILITY_DATE,
  CRAFTED_CPU_MS,
  CRAFTED_SUBREQUESTS,
  type CraftedWorkerCode,
} from "./crafted-source.ts";

export const FOLLOWUP_MAX_RESULT = 100_000;
export const FOLLOWUP_MAX_INPUT = 200_000;

export const DEFAULT_FOLLOWUP_CODE = `export async function run(data) {
  return data;
}`;

const FOLLOWUP_MAIN = `import { run } from "./tool.js";

const MAX_RESULT = ${FOLLOWUP_MAX_RESULT};

export default {
  async fetch(request) {
    let data = null;
    try {
      const body = await request.json();
      if (body && typeof body === "object" && !Array.isArray(body) && "data" in body) data = body.data;
    } catch {
      data = null;
    }
    const value = await run(data);
    let json;
    try {
      json = JSON.stringify(value === undefined ? null : value);
    } catch {
      return Response.json({ error: "The tool result is not JSON." });
    }
    if (typeof json !== "string" || json.length > MAX_RESULT) {
      return Response.json({ error: "The tool result is too long." });
    }
    return new Response(json, { headers: { "content-type": "application/json; charset=utf-8" } });
  },
};
`;

export function isIdentityFollowup(code: string): boolean {
  return code.trim() === DEFAULT_FOLLOWUP_CODE;
}

export function acceptFollowupCode(value: string): { code: string } | { error: string } {
  return acceptCraftedCode(value, "Export async function run(data).");
}

export function serviceData(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export function followupWorkerCode(source: string, outbound: Fetcher | null): CraftedWorkerCode {
  return {
    compatibilityDate: CRAFTED_COMPATIBILITY_DATE,
    mainModule: "index.js",
    modules: {
      "index.js": FOLLOWUP_MAIN,
      "tool.js": source,
    },
    globalOutbound: outbound,
    limits: { cpuMs: CRAFTED_CPU_MS, subRequests: CRAFTED_SUBREQUESTS },
  };
}

export function followupPrompt(): string {
  return [
    "You help the person configure one INTx tool and write its follow-up when needed.",
    "The tool already calls a service. Settings and Triggers are edited in the sidebar; you cannot change them. Guide the person there when they ask.",
    "Answer in plain sentences.",
    "Only when creating or changing the follow-up transform, also return one JSON object in a json fence with a single field, code.",
    "When you are only answering or guiding, do not return a json fence.",
    "When the person asks for a follow-up change, return the whole follow-up again.",
    "code is a JavaScript module. Export one function: export async function run(data) { ... }",
    "run receives the service response and returns the value the tool should return.",
    `The default is: ${DEFAULT_FOLLOWUP_CODE}`,
    "Keep the returned value short.",
    "If data is missing or the wrong type, throw an Error with a short message.",
    "run may call fetch for an http or https URL, read the response, and return JSON.",
    "Do not import code. Do not open a raw socket. Do not call eval or Function. Do not use Node.js or Worker bindings.",
    "Do not put a credential, token, or secret in the source.",
    `Example: {"code":${JSON.stringify(DEFAULT_FOLLOWUP_CODE)}}`,
    "When the person must choose before you can continue, the reply is a widget and nothing else.",
    choiceWidgetPrompt(),
    "Use that widget reply only for the choice.",
  ].join("\n");
}

export function followupTurnPrompt(code: string): string {
  return [followupPrompt(), "The current follow-up follows.", "```json", JSON.stringify({ code }), "```"].join("\n");
}

export function followupChatReply(text: string): { code: string | null; reply: string; error: string | null } {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const reply = text.replace(/```(?:json)?\s*[\s\S]*?```/gi, "").trim();
  if (fenced) {
    const accepted = acceptFollowupReply(fenced[1]);
    if ("error" in accepted) return { code: null, reply, error: accepted.error };
    return { code: accepted.code, reply: reply || "Updated the follow-up.", error: null };
  }
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    const accepted = acceptFollowupReply(trimmed);
    if (!("error" in accepted)) return { code: accepted.code, reply: "", error: null };
  }
  return { code: null, reply: trimmed, error: null };
}

function acceptFollowupReply(text: string): { code: string } | { error: string } {
  const value = readJson(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "The model did not return a follow-up." };
  }
  const code = (value as Record<string, unknown>).code;
  if (typeof code !== "string") return { error: "The model did not return a follow-up." };
  return acceptFollowupCode(code);
}

function readJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as unknown;
  } catch {
    return null;
  }
}
