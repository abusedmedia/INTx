export const BRIDGE_PLUGIN_KEY = "intx_bridge";

export const BRIDGE_SURFACES = [
  "Current User",
  "Agents",
  "Apps",
  "Tools",
  "Agent Activity",
  "App Activity",
  "Tool Activity",
] as const;

export type BridgeSurface = (typeof BRIDGE_SURFACES)[number];
