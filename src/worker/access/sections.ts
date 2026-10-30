import { isToolRunRequest } from "../tools/tool-triggers.ts";
import { isAgentRunRequest } from "../triggers/triggers.ts";

export const MAIN_SECTIONS = ["interfaces", "agents", "skills", "tools", "tables", "activities", "settings"] as const;

export type MainSection = (typeof MAIN_SECTIONS)[number];

export const DEFAULT_GROUP_SECTIONS: MainSection[] = ["interfaces", "agents", "skills"];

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

/** An admin can open every section. A person in no group can open Apps, Agents, and Skills. */
export function visibleSections(admin: boolean, memberSections: readonly (string | null)[]): MainSection[] {
  if (admin) return [...MAIN_SECTIONS];
  if (memberSections.length === 0) return ["interfaces", "agents", "skills"];
  const granted = new Set(
    memberSections.filter((section): section is MainSection => section !== null && isMainSection(section)),
  );
  return MAIN_SECTIONS.filter((section) => granted.has(section));
}

export type MembershipEditing = { section: string | null; editing: boolean };

/** An admin can edit every section. A person in no group can edit Apps, Agents, and Skills. */
export function editableSections(admin: boolean, rows: readonly MembershipEditing[]): MainSection[] {
  if (admin) return [...MAIN_SECTIONS];
  if (rows.length === 0) return ["interfaces", "agents", "skills"];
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
  if (method === "PUT" && /^\/api\/agents\/[^/]+\/(?:tools|triggers)$/.test(path)) return "agents";
  if (method === "POST" && /^\/api\/agents\/[^/]+\/api-token$/.test(path)) return "agents";

  if ((method === "PATCH" || method === "DELETE") && /^\/api\/interfaces\/[^/]+$/.test(path)) return "interfaces";
  if (method === "PUT" && /^\/api\/interfaces\/[^/]+\/(?:tools|agents)$/.test(path)) return "interfaces";
  if (method === "POST" && /^\/api\/interfaces\/[^/]+\/messages$/.test(path)) return "interfaces";
  if (method === "POST" && /^\/api\/interfaces\/[^/]+\/versions\/[^/]+\/restore$/.test(path)) return "interfaces";

  if (method === "PUT" && path === "/api/admin/tools") return "tools";
  if ((method === "PATCH" || method === "DELETE") && /^\/api\/admin\/tools\/[^/]+$/.test(path)) return "tools";
  if (method === "POST" && /^\/api\/admin\/tools\/[^/]+\/messages$/.test(path)) return "tools";
  if (method === "PUT" && /^\/api\/admin\/tools\/[^/]+\/triggers$/.test(path)) return "tools";
  if (method === "POST" && /^\/api\/admin\/tools\/[^/]+\/api-token$/.test(path)) return "tools";

  if ((method === "PATCH" || method === "DELETE") && /^\/api\/skills\/[^/]+$/.test(path)) return "skills";
  if (method === "PUT" && /^\/api\/skills\/[^/]+\/shares$/.test(path)) return "skills";
  if (method === "POST" && /^\/api\/skills\/[^/]+\/files$/.test(path)) return "skills";
  if ((method === "PATCH" || method === "DELETE") && /^\/api\/skills\/[^/]+\/files\/[^/]+$/.test(path)) return "skills";

  if (method === "DELETE" && /^\/api\/tables\/[^/]+\/[^/]+$/.test(path)) return "tables";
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
  if (path === "/api/interfaces" || path.startsWith("/api/interfaces/")) return "interfaces";
  if (path === "/api/agents" || path.startsWith("/api/agents/")) return "agents";
  if (path === "/api/activities" || path.startsWith("/api/activities/")) return "activities";
  if (path === "/api/skills" || path.startsWith("/api/skills/")) return "skills";
  if (path === "/api/admin/tools" || path.startsWith("/api/admin/tools/")) return "tools";
  if (path === "/api/tables" || path.startsWith("/api/tables/")) return "tables";
  if (path === "/api/admin" || path.startsWith("/api/admin/")) return "settings";
  return null;
}
