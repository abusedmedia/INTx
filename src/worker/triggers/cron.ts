const FIELD = /^[0-9*,/-]+$/;

export function isCron(value: string): boolean {
  const parts = value.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  return parts.every((part) => part.length > 0 && part.length <= 32 && FIELD.test(part));
}

/** Five-field cron in UTC. When both the day of the month and the weekday are restricted, either match is enough. */
export function cronMatches(cron: string, when: Date): boolean {
  if (!isCron(cron)) return false;
  const [minute, hour, day, month, weekday] = cron.trim().split(/\s+/);
  if (!fieldMatches(minute, when.getUTCMinutes(), 0, 59)) return false;
  if (!fieldMatches(hour, when.getUTCHours(), 0, 23)) return false;
  if (!fieldMatches(month, when.getUTCMonth() + 1, 1, 12)) return false;
  const dayMatch = fieldMatches(day, when.getUTCDate(), 1, 31);
  const weekMatch = weekdayMatches(weekday, when.getUTCDay());
  if (day !== "*" && weekday !== "*") return dayMatch || weekMatch;
  return dayMatch && weekMatch;
}

export function scheduleMinute(when: Date): string {
  return when.toISOString().slice(0, 16);
}

function weekdayMatches(field: string, day: number): boolean {
  if (fieldMatches(field, day, 0, 7)) return true;
  return day === 0 && fieldMatches(field, 7, 0, 7);
}

function fieldMatches(field: string, value: number, min: number, max: number): boolean {
  return field.split(",").some((part) => partMatches(part, value, min, max));
}

function partMatches(part: string, value: number, min: number, max: number): boolean {
  const [range, stepText] = part.split("/");
  if (range === undefined || part.split("/").length > 2) return false;
  const step = stepText === undefined ? 1 : Number(stepText);
  if (!Number.isInteger(step) || step < 1) return false;
  let start = min;
  let end = max;
  if (range !== "*") {
    const bounds = range.split("-");
    if (bounds.length === 1) {
      start = Number(bounds[0]);
      end = start;
    } else if (bounds.length === 2) {
      start = Number(bounds[0]);
      end = Number(bounds[1]);
    } else {
      return false;
    }
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) return false;
  if (value < start || value > end) return false;
  return (value - start) % step === 0;
}
