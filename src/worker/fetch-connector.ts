export const FIXTURE_BODY = JSON.stringify({
  items: [
    { name: "North", status: "open", count: 4 },
    { name: "South", status: "closed", count: 1 },
    { name: "East", status: "open", count: 2 },
  ],
});

const MAX_BODY = 12_000;

export async function readConnector(baseUrl: string, bearer: string | null): Promise<string> {
  if (baseUrl === "intx://fixture") return FIXTURE_BODY;

  const headers = new Headers({ Accept: "application/json, text/plain" });
  if (bearer) headers.set("Authorization", `Bearer ${bearer}`);

  const response = await fetch(baseUrl, {
    method: "GET",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new Error(`Connector responded ${response.status}`);
  }

  const length = Number(response.headers.get("content-length") ?? "0");
  if (length > MAX_BODY) throw new Error("Connector response is too large");

  const text = await response.text();
  if (text.length > MAX_BODY) return text.slice(0, MAX_BODY);
  return text;
}
