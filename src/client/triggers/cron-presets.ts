export const CRON_PRESETS = [
  { value: "0 * * * *", label: "Every hour" },
  { value: "0 3 * * *", label: "Every day at 3:00" },
  { value: "0 8 * * *", label: "Every day at 8:00" },
  { value: "0 8 * * 1-5", label: "Weekdays at 8:00" },
  { value: "0 8 * * 1", label: "Every Monday at 8:00" },
  { value: "0 3 1 * *", label: "First day of the month at 3:00" },
] as const;

/** The preset this cron matches, or an empty string when the field is custom. */
export function cronPresetValue(cron: string): string {
  const normalized = cron.trim().replace(/\s+/g, " ");
  return CRON_PRESETS.some((preset) => preset.value === normalized) ? normalized : "";
}
