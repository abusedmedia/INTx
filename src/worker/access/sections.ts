import { isToolRunRequest } from "../tools/tool-triggers.ts";
import { isAgentRunRequest } from "../triggers/triggers.ts";

export const MAIN_SECTIONS = ["agents", "apps", "tools", "activities", "settings"] as const;

export type MainSection = (typeof MAIN_SECTIONS)[number];

export const DEFAULT_GROUP_SECTIONS: MainSection[] = ["agents", "apps"];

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

/** An admin can open every section. A person in no group opens none. */
export function visibleSections(admin: boolean, memberSections: readonly (string | null)[]): MainSection[] {
  if (admin) return [...MAIN_SECTIONS];
  const granted = new Set(
    memberSections.filter((section): section is MainSection => section !== null && isMainSection(section)),
  );
  return MAIN_SECTIONS.filter((section) => granted.has(section));
}

export type MembershipEditing = { section: string | null; editing: boolean };

/** An admin can edit every section. A person in no group edits none. */
export function editableSections(admin: boolean, rows: readonly MembershipEditing[]): MainSection[] {
  if (admin) return [...MAIN_SECTIONS];
  const granted = new Set(
    rows
      .filter((row) => row.editing && row.section !== null && isMainSection(row.section))
      .map((row) => row.section as MainSection),
  );
  return MAIN_SECTIONS.filter((section) => granted.has(section));
}

/** The edit of an item in one section. Chat, a run, a page call, and creating an item stay outside it. */
export function editSection(method: string, path: string): MainSection | null {
  if (method === "PATCH" && /^\/api\/agents\/[^/]+$/.test(path)) return "agents";
  if (method === "DELETE" && /^\/api\/agents\/[^/]+$/.test(path)) return "agents";
  if (method === "PUT" && /^\/api\/agents\/[^/]+\/(?:tools|agents|triggers)$/.test(path)) return "agents";
  if (method === "POST" && /^\/api\/agents\/[^/]+\/api-token$/.test(path)) return "agents";

  if ((method === "PATCH" || method === "DELETE") && /^\/api\/apps\/[^/]+$/.test(path)) return "apps";
  if (method === "PUT" && /^\/api\/apps\/[^/]+\/(?:tools|agents)$/.test(path)) return "apps";
  if (method === "POST" && /^\/api\/apps\/[^/]+\/messages$/.test(path)) return "apps";
  if (method === "POST" && /^\/api\/apps\/[^/]+\/versions\/[^/]+\/restore$/.test(path)) return "apps";

  if (method === "PUT" && path === "/api/admin/tools") return "tools";
  if ((method === "PATCH" || method === "DELETE") && /^\/api\/admin\/tools\/[^/]+$/.test(path)) return "tools";
  if (method === "POST" && /^\/api\/admin\/tools\/[^/]+\/messages$/.test(path)) return "tools";
  if (method === "PUT" && /^\/api\/admin\/tools\/[^/]+\/triggers$/.test(path)) return "tools";
  if (method === "POST" && /^\/api\/admin\/tools\/[^/]+\/api-token$/.test(path)) return "tools";
  if ((method === "POST" || method === "DELETE") && /^\/api\/admin\/tools\/[^/]+\/oauth$/.test(path)) return "tools";

  if (method === "DELETE" && /^\/api\/tables\/[^/]+\/[^/]+$/.test(path)) return "settings";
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
  if (isAgentRunRequest(method, path) || isToolRunRequest(method, path)) return null;
  if (path === "/api/apps" || path.startsWith("/api/apps/")) return "apps";
  if (path === "/api/agents" || path.startsWith("/api/agents/")) return "agents";

  if (path === "/api/activities" || path.startsWith("/api/activities/")) return "activities";
  if (path === "/api/admin/tools" || path.startsWith("/api/admin/tools/")) return "tools";
  if (path === "/api/tables" || path.startsWith("/api/tables/")) return "settings";
  if (path === "/api/admin" || path.startsWith("/api/admin/")) return "settings";
  return null;
}
