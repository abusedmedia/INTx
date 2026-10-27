export type ArtifactRow = Record<string, string | number | boolean>;

export type ArtifactContent = {
  title: string;
  answer: string;
  rows: ArtifactRow[];
};

function plainValue(value: unknown): string | number | boolean | null {
  if (typeof value === "string") return value.slice(0, 200);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean") return value;
  return null;
}

export function sanitizeRows(value: unknown): ArtifactRow[] {
  if (!Array.isArray(value)) return [];
  const rows: ArtifactRow[] = [];
  for (const item of value.slice(0, 50)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row: ArtifactRow = {};
    for (const [key, cell] of Object.entries(item).slice(0, 12)) {
      const plain = plainValue(cell);
      if (plain !== null && key.length > 0 && key.length <= 40) row[key] = plain;
    }
    if (Object.keys(row).length > 0) rows.push(row);
  }
  return rows;
}

export function parseModelArtifact(text: string): ArtifactContent | null {
  const fenced = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = fenced.indexOf("{");
  const end = fenced.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(fenced.slice(start, end + 1)) as {
      title?: unknown;
      answer?: unknown;
      rows?: unknown;
    };
    const title = typeof parsed.title === "string" ? parsed.title.slice(0, 120).trim() : "";
    const answer = typeof parsed.answer === "string" ? parsed.answer.slice(0, 2000).trim() : "";
    if (!title || !answer) return null;
    return { title, answer, rows: sanitizeRows(parsed.rows) };
  } catch {
    return null;
  }
}

export function artifactFromConnector(body: string): ArtifactContent {
  try {
    const parsed = JSON.parse(body) as unknown;
    const rows = Array.isArray(parsed)
      ? sanitizeRows(parsed)
      : parsed && typeof parsed === "object" && "items" in parsed
        ? sanitizeRows((parsed as { items: unknown }).items)
        : [];
    if (rows.length > 0) {
      return {
        title: "Connector response",
        answer: "Workers AI did not answer, so this view is the connector response.",
        rows,
      };
    }
  } catch {
    // The body is not JSON. Fall through to text.
  }
  return {
    title: "Connector response",
    answer: body.slice(0, 2000),
    rows: [],
  };
}
