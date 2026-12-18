export const PLATFORM_BUILDER_MCP_NAMES = [
  "models_list",
  "activities_list",
  "users_list",
  "groups_list",
  "cost_read",
] as const;

export type PlatformBuilderMcpName = (typeof PLATFORM_BUILDER_MCP_NAMES)[number];

export function isPlatformBuilderMcpName(name: string): name is PlatformBuilderMcpName {
  return (PLATFORM_BUILDER_MCP_NAMES as readonly string[]).includes(name);
}
