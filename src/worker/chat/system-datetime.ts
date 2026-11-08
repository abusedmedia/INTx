const DATE_TIME_PREFIX =
  /^Current date and time \(UTC\): \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z\n\n?/;

export function currentDateTimeLine(now: Date = new Date()): string {
  return `Current date and time (UTC): ${now.toISOString()}`;
}

export function withCurrentDateTime(system: string, now: Date = new Date()): string {
  const body = system.replace(DATE_TIME_PREFIX, "");
  return `${currentDateTimeLine(now)}\n\n${body}`;
}
