import type { ToolPlugin, ToolSettingValue } from "../types.ts";
import { BRIDGE_PLUGIN_KEY, BRIDGE_SURFACES } from "./key.ts";

export { BRIDGE_PLUGIN_KEY, BRIDGE_SURFACES };

const tool: ToolPlugin = {
  key: BRIDGE_PLUGIN_KEY,
  name: "INTx Bridge",
  description:
    "Reads INTx platform data for this instance's surface: the signed-in person, or the agents, apps, or tools that person can open. Use when the page or agent needs that list or identity. Schedule and API calls have no signed-in person; Current User, Agents, and Apps then return an error. Tools still lists enabled tools on the deployment.",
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
  parametersFor() {
    return { type: "object", properties: {}, required: [] };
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
