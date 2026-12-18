import { isToolRunRequest } from "../tools/tool-triggers.ts";
import { isWorkflowRunRequest } from "../workflows/paths.ts";
import { isAgentRunRequest } from "../triggers/triggers.ts";

export const MAIN_SECTIONS = ["agents", "apps", "workflows", "tools", "models", "activities", "settings"] as const;

export type MainSection = (typeof MAIN_SECTIONS)[number];

export const DEFAULT_GROUP_SECTIONS: MainSection[] = ["agents"];

/** Apps, Agents, Tools, Workflows, and Models expose an Editing checkbox. Activities never edits. Settings pages edit per group. */
export const SECTIONS_WITH_EDITING_OPTION = ["apps", "agents", "tools", "workflows", "models"] as const;

export function isMainSection(value: string): value is MainSection {
  return (MAIN_SECTIONS as readonly string[]).includes(value);
}

export function parseSectionList(value: unknown): MainSection[] | null {
  if (!Array.isArray(value) || value.length > MAIN_SECTIONS.length) return null;
  const sections: MainSection[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !isMainSection(item)) return null;
    if (!sections.includes(item)) sections.push(item);
  }
  return sections;
}

/** Drop Activities editing. Models editing is kept when the section is open. */
export function normalizeGroupEditing(
  sections: readonly MainSection[],
  editing: readonly MainSection[],
): MainSection[] {
  const open = new Set(sections);
  const option = new Set<string>(SECTIONS_WITH_EDITING_OPTION);
  const next: MainSection[] = [];
  for (const section of editing) {
    if (!open.has(section) || !option.has(section) || next.includes(section)) continue;
    next.push(section);
  }
  return next;
}

/** An admin can open every section. A person in no group opens none. */
export function visibleSections(admin: boolean, memberSections: readonly (string | null)[]): MainSection[] {
  if (admin) return [...MAIN_SECTIONS];
  const granted = new Set(
    memberSections.filter((section): section is MainSection => section !== null && isMainSection(section)),
  );
  return MAIN_SECTIONS.filter((section) => granted.has(section));
}

export type MembershipEditing = { section: string | null; editing: boolean };

/** An admin can edit every section. A person in no group edits none. Activities never edits. */
export function editableSections(admin: boolean, rows: readonly MembershipEditing[]): MainSection[] {
  if (admin) return [...MAIN_SECTIONS];
  const granted = new Set(
    rows
      .filter(
        (row) =>
          row.editing &&
          row.section !== null &&
          isMainSection(row.section) &&
          row.section !== "activities",
      )
      .map((row) => row.section as MainSection),
  );
  return MAIN_SECTIONS.filter((section) => granted.has(section));
}

/** The edit of an item in one section. Chat, a run, a page call, and creating an item stay outside it. */
export function editSection(method: string, path: string): MainSection | null {
  if (method === "PATCH" && /^\/api\/agents\/[^/]+$/.test(path)) return "agents";
  if (method === "PATCH" && /^\/api\/agents\/[^/]+\/interface$/.test(path)) return "agents";
  if (method === "POST" && /^\/api\/agents\/[^/]+\/interface\/versions\/[^/]+\/restore$/.test(path)) return "agents";
  if (method === "DELETE" && /^\/api\/agents\/[^/]+$/.test(path)) return "agents";
  if (method === "PUT" && /^\/api\/agents\/[^/]+\/(?:tools|agents|triggers|workflows|database|files)$/.test(path)) {
    return "agents";
  }
  if (method === "POST" && /^\/api\/agents\/[^/]+\/database-proposal$/.test(path)) return "agents";
  if (method === "POST" && /^\/api\/agents\/[^/]+\/api-token$/.test(path)) return "agents";
  if (method === "GET" && /^\/api\/agents\/[^/]+\/export$/.test(path)) return "agents";

  if ((method === "PATCH" || method === "DELETE") && /^\/api\/apps\/[^/]+$/.test(path)) return "apps";
  if (method === "PUT" && /^\/api\/apps\/[^/]+\/(?:tools|agents|workflows)$/.test(path)) return "apps";
  if (method === "POST" && /^\/api\/apps\/[^/]+\/versions\/[^/]+\/restore$/.test(path)) return "apps";
  if (method === "GET" && /^\/api\/apps\/[^/]+\/export$/.test(path)) return "apps";

  if (method === "PUT" && path === "/api/admin/tools") return "tools";
  if ((method === "PATCH" || method === "DELETE") && /^\/api\/admin\/tools\/[^/]+$/.test(path)) return "tools";
  if (method === "POST" && /^\/api\/admin\/tools\/[^/]+\/messages$/.test(path)) return "tools";
  if (method === "PUT" && /^\/api\/admin\/tools\/[^/]+\/triggers$/.test(path)) return "tools";
  if (method === "PUT" && /^\/api\/admin\/tools\/[^/]+\/presets$/.test(path)) return "tools";
  if (method === "PUT" && /^\/api\/admin\/tools\/[^/]+\/pricing$/.test(path)) return "tools";
  if (method === "GET" && /^\/api\/admin\/tools\/[^/]+\/export$/.test(path)) return "tools";
  if (method === "POST" && /^\/api\/admin\/tools\/[^/]+\/api-token$/.test(path)) return "tools";
  if (method === "POST" && /^\/api\/admin\/tools\/[^/]+\/cache\/purge$/.test(path)) return "tools";
  if ((method === "POST" || method === "DELETE") && /^\/api\/admin\/tools\/[^/]+\/oauth$/.test(path)) return "tools";

  if ((method === "PATCH" || method === "DELETE") && /^\/api\/workflows\/[^/]+$/.test(path)) return "workflows";
  if (method === "PUT" && /^\/api\/workflows\/[^/]+\/triggers$/.test(path)) return "workflows";
  if (method === "POST" && /^\/api\/workflows\/[^/]+\/api-token$/.test(path)) return "workflows";
  if (method === "GET" && /^\/api\/workflows\/[^/]+\/export$/.test(path)) return "workflows";

  if (method === "PUT" && path === "/api/models") return "models";
  if (method === "POST" && path === "/api/models/providers") return "models";
  if ((method === "PATCH" || method === "DELETE") && /^\/api\/models\/providers\/[^/]+$/.test(path)) return "models";
  if (method === "GET" && /^\/api\/models\/providers\/[^/]+\/export$/.test(path)) return "models";

  if (
    method !== "GET" &&
    method !== "HEAD" &&
    (path === "/api/admin" || path.startsWith("/api/admin/")) &&
    path !== "/api/admin/tools" &&
    !path.startsWith("/api/admin/tools/")
  ) {
    return "settings";
  }
  return null;
}

export function sectionForPath(method: string, path: string): MainSection | null {
  if (isAgentRunRequest(method, path) || isToolRunRequest(method, path) || isWorkflowRunRequest(method, path)) return null;
  if (path === "/api/apps" || path.startsWith("/api/apps/")) return "apps";
  if (path === "/api/agents" || path.startsWith("/api/agents/")) return "agents";
  if (path === "/api/workflows" || path.startsWith("/api/workflows/")) return "workflows";

  if (path === "/api/activities" || path.startsWith("/api/activities/")) return "activities";
  if (path === "/api/models" || path.startsWith("/api/models/")) return "models";
  if (path === "/api/admin/tools" || path.startsWith("/api/admin/tools/")) return "tools";
  if (path === "/api/admin" || path.startsWith("/api/admin/")) return "settings";
  if (path === "/api/me/sidebar-order/apps") return "apps";
  if (path === "/api/me/sidebar-order/agents") return "agents";
  if (path === "/api/me/sidebar-order/tools") return "tools";
  return null;
}
