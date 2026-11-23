import type { ToolParameters, ToolPlugin, ToolSettingValue } from "../types.ts";
import { BRIDGE_PLUGIN_KEY, BRIDGE_SURFACES } from "./key.ts";

export { BRIDGE_PLUGIN_KEY, BRIDGE_SURFACES };

const tool: ToolPlugin = {
  key: BRIDGE_PLUGIN_KEY,
  name: "INTx Bridge",
  description:
    "Reads INTx platform data for this instance's surface: the signed-in person, the agents, apps, or tools that person can open, or activity for agents, apps, or tools. Use when the page or agent needs that list, identity, or usage history. On an agent schedule or API turn, person-scoped surfaces use the agent owner. A tool's own Schedule or API trigger has no person; Current User, Agents, Apps, Agent Activity, and App Activity then return an error. Tools and Tool Activity still read the deployment.",
  parameters: { type: "object", properties: {}, required: [] },
  settings: [
    {
      type: "choice",
      key: "surface",
      label: "Surface",
      description: "What this bridge returns. One surface per instance.",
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
    if (surface !== "Agent Activity" && surface !== "App Activity" && surface !== "Tool Activity") {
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

export default tool;
