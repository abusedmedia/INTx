export const APP_SECTIONS = ["interfaces", "agents", "skills", "tools", "tables", "activities", "settings"] as const;

export type AppSection = (typeof APP_SECTIONS)[number];

export function isAppSection(value: string): value is AppSection {
  return (APP_SECTIONS as readonly string[]).includes(value);
}

export function readAppSections(admin: boolean, value: unknown): AppSection[] {
  if (!Array.isArray(value)) return admin ? [...APP_SECTIONS] : ["interfaces", "agents", "skills"];
  const sections: AppSection[] = [];
  for (const item of value) {
    if (typeof item === "string" && isAppSection(item) && !sections.includes(item)) sections.push(item);
  }
  return sections;
}
