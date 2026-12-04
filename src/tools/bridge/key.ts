export const BRIDGE_PLUGIN_KEY = "intx_bridge";

export const BRIDGE_SURFACES = [
  "Current User",
  "Agents",
  "Apps",
  "Tools",
  "Agent Activity",
  "App Activity",
  "Tool Activity",
  "App Source",
  "Send Email",
] as const;

/** Surfaces that need Activities section access (and a signed-in person). */
export const BRIDGE_ACTIVITIES_SURFACES = [
  "Agent Activity",
  "App Activity",
  "Tool Activity",
  "App Source",
] as const;

export type BridgeSurface = (typeof BRIDGE_SURFACES)[number];
