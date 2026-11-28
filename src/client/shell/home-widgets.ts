import { APP_SECTIONS, type AppSection } from "../sections.ts";

export const HOME_SECTION: Record<AppSection, { label: string; href: string }> = {
  apps: { label: "Apps", href: "/apps" },
  agents: { label: "Agents", href: "/agents" },
  tools: { label: "Tools", href: "/tools" },
  workflows: { label: "Workflows", href: "/workflows" },
  activities: { label: "Activities", href: "/activities" },
  settings: { label: "Settings", href: "/settings" },
};

/** Sections this person can open, in the header order. */
export function homeSections(open: readonly AppSection[]): AppSection[] {
  return APP_SECTIONS.filter((id) => open.includes(id));
}
