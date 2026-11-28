import { DEFAULT_ACCENT, isAccentColor, type AccentColor } from "../../accent.ts";
import { DEFAULT_COMPANY_NAME } from "../../branding.ts";

export { DEFAULT_COMPANY_NAME };

function varString(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Accent from the Worker var ACCENT_COLOR. Falls back to the default Mantine name. */
export function readAccent(env: Env): AccentColor {
  const value = varString(env.ACCENT_COLOR as string | undefined);
  return isAccentColor(value) ? value : DEFAULT_ACCENT;
}

/** Live dictation is offered only when LIVE_DICTATION is the string "true". */
export function liveDictationEnabled(env: Env): boolean {
  return varString(env.LIVE_DICTATION as string | undefined) === "true";
}

/** Browser title and header brand. Empty COMPANY_NAME falls back to INTx. */
export function readCompanyName(env: Env): string {
  return varString(env.COMPANY_NAME as string | undefined) || DEFAULT_COMPANY_NAME;
}

/** Optional logo URL or asset path. Empty means show the company name only. */
export function readCompanyLogo(env: Env): string {
  return varString(env.COMPANY_LOGO as string | undefined);
}
