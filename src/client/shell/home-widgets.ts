import { APP_SECTIONS, type AppSection } from "../sections.ts";

export type HomeSection = Exclude<AppSection, "models">;

export const HOME_SECTION: Record<HomeSection, { label: string; href: string }> = {
  apps: { label: "Apps", href: "/apps" },
  agents: { label: "Agents", href: "/agents" },
  tools: { label: "Tools", href: "/tools" },
  workflows: { label: "Workflows", href: "/workflows" },
  activities: { label: "Activities", href: "/activities" },
  settings: { label: "Settings", href: "/settings" },
};

/** Sections this person can open, in the header order. Models stays in the header only. */
export function homeSections(open: readonly AppSection[]): HomeSection[] {
  return APP_SECTIONS.filter((id): id is HomeSection => id !== "models" && open.includes(id));
}
