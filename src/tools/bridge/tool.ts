import type { ToolParameters, ToolPlugin, ToolSettingValue } from "../types.ts";
import { BRIDGE_ACTIVITIES_SURFACES, BRIDGE_PLUGIN_KEY, BRIDGE_SURFACES } from "./key.ts";

/** Shown in Settings and in the model description for the Send Email surface. */
export const SEND_EMAIL_NOTICE =
  "The From address is EMAIL_FROM, and it must be an address on a domain configured in Email Routing. On the Workers Free plan each recipient must be a verified destination address. On Workers Paid a recipient can be any address: 3,000 emails a month are included, then $0.35 per 1,000. Mail to a verified destination address stays free on either plan.";

export { BRIDGE_PLUGIN_KEY, BRIDGE_SURFACES, BRIDGE_ACTIVITIES_SURFACES };

const tool: ToolPlugin = {
  key: BRIDGE_PLUGIN_KEY,
  name: "INTx Bridge",
  description:
    "Reads INTx platform data for this instance's surface, or sends one email. Surfaces cover the signed-in person, the agents, apps, or tools that person can open, activity for agents, apps, or tools, an app's source and settings, or Send Email. Agent Activity includes model, tokens, and cost when recorded. App Source returns one app's component source and settings. Send Email sends one message from EMAIL_FROM, an address on a domain configured in Email Routing. On the Workers Free plan each recipient must be a verified destination address. On Workers Paid the recipient can be any address. Activity and App Source need the Activities section for that person. Use when the page or agent needs that list, identity, usage history, app source, or to send that message. On an agent schedule or API turn, person-scoped surfaces use the agent owner. A tool's own Schedule or API trigger has no person; person-scoped surfaces then return an error. Tools and Send Email still run. Send Email does not need a person.",
  parameters: { type: "object", properties: {}, required: [] },
  settings: [
    {
      type: "choice",
      key: "surface",
      label: "Surface",
      description: "What this bridge does. One surface per instance.",
      choices: BRIDGE_SURFACES,
    },
  ],
  acceptSettings(values, mode) {
    const surface = typeof values.surface === "string" ? values.surface : "";
    if (!BRIDGE_SURFACES.includes(surface as (typeof BRIDGE_SURFACES)[number])) {
      return { error: "Choose a surface." };
    }
    if (mode === "enable" && !surface) return { error: "Choose a surface." };
    return { values: { ...values, surface } };
  },
  parametersFor(values) {
    const surface = bridgeSurface(values);
    if (surface === "Send Email") {
      const parameters: ToolParameters = {
        type: "object",
        properties: {
          to: { type: "string", description: "One recipient address." },
          subject: { type: "string", description: "Subject line." },
          text: { type: "string", description: "Plain-text body." },
          html: { type: "string", description: "Optional HTML body. Omit it to send text only." },
        },
        required: ["to", "subject", "text"],
      };
      return parameters;
    }
    if (surface === "App Source") {
      return {
        type: "object",
        properties: {
          appId: {
            type: "string",
            description: "The app to inspect. Required.",
          },
        },
        required: ["appId"],
      };
    }
    if (
      surface !== "Agent Activity" &&
      surface !== "App Activity" &&
      surface !== "Tool Activity"
    ) {
      return { type: "object", properties: {}, required: [] };
    }
    const idKey = surface === "Agent Activity" ? "agentId" : surface === "App Activity" ? "appId" : "toolKey";
    const idLabel = surface === "Agent Activity" ? "agent" : surface === "App Activity" ? "app" : "tool";
    const properties: ToolParameters["properties"] = {
      [idKey]: {
        type: "string",
        description: `Limit the result to this ${idLabel}. Omit it to read every ${idLabel} this surface can see.`,
      },
      limit: {
        type: "number",
        description: "How many recent rows to return, from 1 to 100. Default 50.",
      },
      since: {
        type: "string",
        description: "ISO time. Only rows at or after this time.",
      },
    };
    return { type: "object", properties, required: [] };
  },
  code: `return surfaceData;`,
  run(_args, _env, _values, _context) {
    return JSON.stringify({ error: "Save an instance of this bridge." });
  },
};

export function bridgeSurface(values: Record<string, ToolSettingValue> | undefined): string {
  return typeof values?.surface === "string" ? values.surface : "";
}

export function bridgeNeedsActivities(surface: string): boolean {
  return (BRIDGE_ACTIVITIES_SURFACES as readonly string[]).includes(surface);
}

/** Default tool name and model description for one bridge surface. */
export function bridgeIdentity(surface: string): { name: string; description: string } {
  switch (surface) {
    case "Current User":
      return {
        name: "Current User",
        description:
          "Returns the signed-in person's id, email, name, admin flag, createdAt, lastLoginAt, lastAccessAt, groups, open sections, and sections they may edit. Use when the page or agent needs who is calling and what they can open.",
      };
    case "Agents":
      return {
        name: "Agents",
        description: "Lists the agents this person can open. Use when the page or agent needs that catalog.",
      };
    case "Apps":
      return {
        name: "Apps",
        description:
          "Lists the apps this person can open, with folder, starred, public, and input model. Use when the page or agent needs that catalog.",
      };
    case "Tools":
      return {
        name: "Tools",
        description: "Lists enabled instantiable tools on the deployment. Use when the page or agent needs that catalog.",
      };
    case "Agent Activity":
      return {
        name: "Agent Activity",
        description:
          "Returns recent runs for agents this person owns, including model, tokens, and cost when recorded. Needs the Activities section. Use when the page or agent needs that usage history.",
      };
    case "App Activity":
      return {
        name: "App Activity",
        description:
          "Returns opens of apps this person owns. Needs the Activities section. Use when the page or agent needs that usage history.",
      };
    case "Tool Activity":
      return {
        name: "Tool Activity",
        description:
          "Returns recent calls of enabled tools. Needs the Activities section. Use when the page or agent needs that usage history.",
      };
    case "App Source":
      return {
        name: "App Source",
        description:
          "Returns one app's component source plus provider, model, input model, and checked tools and agents. Needs the Activities section and an appId. Use when an agent should inspect an app.",
      };
    case "Send Email":
      return {
        name: "Send Email",
        description: `Sends one email from the deployment address in EMAIL_FROM. Use when the page, agent, or workflow should send that message. ${SEND_EMAIL_NOTICE}`,
      };
    default:
      return { name: tool.name, description: tool.description };
  }
}

/** True when the name is still a generated bridge default (template or any surface). */
export function isBridgeDefaultName(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed === tool.name) return true;
  return BRIDGE_SURFACES.some((surface) => bridgeIdentity(surface).name === trimmed);
}

/** True when the description is still a generated bridge default. */
export function isBridgeDefaultDescription(description: string): boolean {
  const trimmed = description.trim();
  if (trimmed === tool.description) return true;
  return BRIDGE_SURFACES.some((surface) => bridgeIdentity(surface).description === trimmed);
}

export default tool;
