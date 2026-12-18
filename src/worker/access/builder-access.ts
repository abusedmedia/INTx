import { isAdminEmail } from "../auth/admins.ts";
import type { GrantableSettingsPageId } from "./settings-pages.ts";
import { sectionAccessMessage } from "./section-access.ts";
import type { MainSection } from "./sections.ts";
import { editingForUser, sectionsForUser, settingsPagesForUser } from "./groups-db.ts";
import { readUser } from "./users-db.ts";

export type BuilderAccount = { id: string; email: string; admin: boolean };

export { sectionAccessMessage };

export async function builderAccount(env: Env, userId: string): Promise<BuilderAccount | { error: string }> {
  const user = await readUser(env, userId);
  if (!user) return { error: "Sign in with Google." };
  return { id: user.id, email: user.email, admin: isAdminEmail(env.ADMIN_EMAILS, user.email) };
}

export async function sectionAccessError(
  env: Env,
  userId: string,
  section: MainSection,
  mode: "read" | "write",
): Promise<string | null> {
  const account = await builderAccount(env, userId);
  if ("error" in account) return account.error;
  const [sections, editing] = await Promise.all([
    sectionsForUser(env, userId, account.admin),
    mode === "write" ? editingForUser(env, userId, account.admin) : Promise.resolve([] as MainSection[]),
  ]);
  return sectionAccessMessage(sections.includes(section), editing.includes(section), mode);
}

export async function settingsPageError(
  env: Env,
  userId: string,
  page: GrantableSettingsPageId,
): Promise<string | null> {
  const account = await builderAccount(env, userId);
  if ("error" in account) return account.error;
  const pages = await settingsPagesForUser(env, userId, account.admin);
  if (!pages.includes(page)) return "This settings page is not open to you.";
  return null;
}
