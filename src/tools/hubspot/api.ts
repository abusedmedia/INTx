const API = "https://api.hubapi.com";
const MAX_RESULT = 12_000;
const MAX_NAME = 512;
const MAX_TEXT = 4_000;
const MAX_QUERY = 200;
const MAX_EMAIL = 320;
const MAX_PROP = 64;
const MAX_PROPS = 20;
const LIST_LIMIT = 50;
const SEARCH_LIMIT = 20;
const MAX_AFTER = 200;

export const HUBSPOT_OBJECTS = ["contacts", "companies", "deals"] as const;
export type HubSpotObject = (typeof HUBSPOT_OBJECTS)[number];

export const HUBSPOT_OPERATIONS = [
  "list_contacts",
  "get_contact",
  "search_contacts",
  "create_contact",
  "update_contact",
  "list_companies",
  "get_company",
  "search_companies",
  "create_company",
  "update_company",
  "list_deals",
  "get_deal",
  "search_deals",
  "create_deal",
  "update_deal",
  "archive",
] as const;

const OPERATIONS = new Set<string>(HUBSPOT_OPERATIONS);
const OBJECTS = new Set<string>(HUBSPOT_OBJECTS);

const DEFAULT_PROPERTIES: Record<HubSpotObject, readonly string[]> = {
  contacts: ["email", "firstname", "lastname", "phone", "company", "jobtitle", "lifecyclestage"],
  companies: ["name", "domain", "phone", "city", "industry", "website"],
  deals: ["dealname", "amount", "dealstage", "pipeline", "closedate"],
};

export type HubSpotSecrets = {
  accessToken: string;
  clientToken: string;
};

type HubSpotCall = {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
  kind: "list" | "record" | "search" | "archive";
  object: HubSpotObject;
};

type RecordOut = {
  id: string;
  object: HubSpotObject;
  properties: Record<string, string>;
  archived?: boolean;
  truncated?: boolean;
};

export async function runHubSpot(
  args: Record<string, unknown>,
  secrets: HubSpotSecrets,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const hidden = [secrets.accessToken, secrets.clientToken].filter((value) => value.length >= 8);
  const built = buildCall(args);
  if ("error" in built) return seal({ error: built.error }, hidden);
  if (!usable(secrets.accessToken)) return seal({ error: "The access token is not usable." }, hidden);
  if (!usable(secrets.clientToken)) return seal({ error: "The client token is not usable." }, hidden);
  try {
    const response = await send(built.call, secrets, fetchImpl);
    return seal(await readResult(built.call, response), hidden);
  } catch (error) {
    return seal({ error: failureMessage(error) }, hidden);
  }
}

function buildCall(args: Record<string, unknown>): { call: HubSpotCall } | { error: string } {
  const operation = typeof args.operation === "string" ? args.operation.trim() : "";
  if (!OPERATIONS.has(operation)) return { error: "Pass an operation." };
  if (operation === "archive") {
    const object = readObject(args.object);
    if (typeof object !== "string") return object;
    const id = readId(args.id);
    if (typeof id !== "string") return id;
    return { call: { method: "DELETE", path: `/crm/v3/objects/${object}/${id}`, kind: "archive", object } };
  }
  const object = objectFor(operation);
  if (operation.startsWith("list_")) {
    const properties = readProperties(args.properties, object);
    if ("error" in properties) return properties;
    const after = optionalAfter(args.after);
    if (typeof after !== "string" && after !== undefined) return after;
    const query: Record<string, string> = {
      limit: String(LIST_LIMIT),
      properties: properties.properties.join(","),
    };
    if (after) query.after = after;
    return {
      call: {
        method: "GET",
        path: `/crm/v3/objects/${object}`,
        query,
        kind: "list",
        object,
      },
    };
  }
  if (operation.startsWith("get_")) {
    const properties = readProperties(args.properties, object);
    if ("error" in properties) return properties;
    const email = optionalEmail(args.email);
    if (typeof email !== "string" && email !== undefined) return email;
    if (email) {
      if (object !== "contacts") return { error: "Pass an id." };
      return {
        call: {
          method: "GET",
          path: `/crm/v3/objects/contacts/${encodeURIComponent(email)}`,
          query: { idProperty: "email", properties: properties.properties.join(",") },
          kind: "record",
          object,
        },
      };
    }
    const id = readId(args.id);
    if (typeof id !== "string") return id;
    return {
      call: {
        method: "GET",
        path: `/crm/v3/objects/${object}/${id}`,
        query: { properties: properties.properties.join(",") },
        kind: "record",
        object,
      },
    };
  }
  if (operation.startsWith("search_")) {
    const query = readText(args.query, "search text", MAX_QUERY, "required");
    if (typeof query !== "string") return query;
    const properties = readProperties(args.properties, object);
    if ("error" in properties) return properties;
    const after = optionalAfter(args.after);
    if (typeof after !== "string" && after !== undefined) return after;
    const body: Record<string, unknown> = {
      query,
      limit: SEARCH_LIMIT,
      properties: properties.properties,
    };
    if (after) body.after = after;
    return {
      call: {
        method: "POST",
        path: `/crm/v3/objects/${object}/search`,
        body,
        kind: "search",
        object,
      },
    };
  }
  if (operation.startsWith("create_")) {
    const properties = writeProperties(args, object, "create");
    if ("error" in properties) return properties;
    return {
      call: {
        method: "POST",
        path: `/crm/v3/objects/${object}`,
        body: { properties: properties.properties },
        kind: "record",
        object,
      },
    };
  }
  const id = readId(args.id);
  if (typeof id !== "string") return id;
  const properties = writeProperties(args, object, "update");
  if ("error" in properties) return properties;
  return {
    call: {
      method: "PATCH",
      path: `/crm/v3/objects/${object}/${id}`,
      body: { properties: properties.properties },
      kind: "record",
      object,
    },
  };
}

function objectFor(operation: string): HubSpotObject {
  if (operation.includes("contact")) return "contacts";
  if (operation.includes("compan")) return "companies";
  return "deals";
}

function readObject(value: unknown): HubSpotObject | { error: string } {
  if (typeof value !== "string" || !OBJECTS.has(value.trim())) {
    return { error: "Pass object as contacts, companies, or deals." };
  }
  return value.trim() as HubSpotObject;
}

function usable(value: string): boolean {
  return value.length >= 8 && value.length <= 512 && /^[A-Za-z0-9._~+/-]+$/.test(value);
}

async function send(call: HubSpotCall, secrets: HubSpotSecrets, fetchImpl: typeof fetch): Promise<Response> {
  const headers = new Headers({
    Authorization: `Bearer ${secrets.accessToken}`,
    Accept: "application/json",
  });
  const init: RequestInit = {
    method: call.method,
    headers,
    signal: AbortSignal.timeout(10_000),
  };
  if (call.body) {
    headers.set("Content-Type", "application/json");
    init.body = JSON.stringify(call.body);
  }
  return hubspotFetch(fetchImpl, endpoint(call), init);
}

function endpoint(call: HubSpotCall): string {
  const url = new URL(`${API}${call.path}`);
  if (url.origin !== "https://api.hubapi.com") throw new Error("HubSpot redirected the request.");
  for (const [key, value] of Object.entries(call.query ?? {})) url.searchParams.set(key, value);
  return url.toString();
}

async function hubspotFetch(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const response = await fetchImpl(url, { ...init, redirect: "manual" });
  if (response.type === "opaqueredirect" || response.status === 0 || (response.status >= 300 && response.status < 400)) {
    await response.body?.cancel();
    throw new Error("HubSpot redirected the request.");
  }
  return response;
}

async function readResult(call: HubSpotCall, response: Response): Promise<Record<string, unknown>> {
  if (call.kind === "archive") {
    if (response.status === 204 || response.ok) {
      await response.body?.cancel();
      return { id: call.path.split("/").pop() ?? "", object: call.object, archived: true };
    }
    return { error: await readError(response) };
  }
  if (!response.ok) return { error: await readError(response) };
  const body = await readJson(response);
  if (call.kind === "list" || call.kind === "search") return collection(body, call.object);
  const record = recordFrom(body, call.object);
  if (!record) return { error: "HubSpot returned an unexpected result." };
  return record;
}

function collection(body: unknown, object: HubSpotObject): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "HubSpot returned an unexpected result." };
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.results)) return { error: "HubSpot returned an unexpected result." };
  const items = record.results
    .map((item) => recordFrom(item, object))
    .filter((item): item is RecordOut => item !== null)
    .slice(0, LIST_LIMIT);
  const truncated = items.length < record.results.length;
  const after = nextAfter(record.paging);
  return {
    [object]: items,
    ...(after ? { after } : {}),
    ...(truncated ? { truncated: true } : {}),
  };
}

function nextAfter(paging: unknown): string | undefined {
  if (!paging || typeof paging !== "object" || Array.isArray(paging)) return undefined;
  const next = (paging as Record<string, unknown>).next;
  if (!next || typeof next !== "object" || Array.isArray(next)) return undefined;
  const after = (next as Record<string, unknown>).after;
  if (typeof after !== "string" && typeof after !== "number") return undefined;
  const value = String(after).trim();
  if (!value || value.length > MAX_AFTER) return undefined;
  return value;
}

function recordFrom(value: unknown, object: HubSpotObject): RecordOut | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id : "";
  if (!id) return null;
  const props =
    record.properties && typeof record.properties === "object" && !Array.isArray(record.properties)
      ? (record.properties as Record<string, unknown>)
      : {};
  const properties: Record<string, string> = {};
  let truncated = false;
  for (const [key, raw] of Object.entries(props)) {
    if (typeof raw !== "string" || !raw) continue;
    if (raw.length > MAX_TEXT) {
      properties[key] = raw.slice(0, MAX_TEXT);
      truncated = true;
    } else {
      properties[key] = raw;
    }
  }
  const out: RecordOut = { id, object, properties };
  if (typeof record.archived === "boolean") out.archived = record.archived;
  if (truncated) out.truncated = true;
  return out;
}

function readProperties(
  value: unknown,
  object: HubSpotObject,
): { properties: string[] } | { error: string } {
  if (value === undefined || value === null || value === "") {
    return { properties: [...DEFAULT_PROPERTIES[object]] };
  }
  if (typeof value !== "string") return { error: "Pass properties as a comma-separated list." };
  const names = value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!names.length) return { properties: [...DEFAULT_PROPERTIES[object]] };
  if (names.length > MAX_PROPS) return { error: `Use at most ${MAX_PROPS} properties.` };
  for (const name of names) {
    if (!/^[a-z][a-z0-9_]{0,63}$/i.test(name) || name.length > MAX_PROP) {
      return { error: "Pass properties as a comma-separated list." };
    }
  }
  return { properties: names };
}

function writeProperties(
  args: Record<string, unknown>,
  object: HubSpotObject,
  mode: "create" | "update",
): { properties: Record<string, string> } | { error: string } {
  const properties: Record<string, string> = {};
  const fields =
    object === "contacts"
      ? (["email", "firstname", "lastname", "phone", "company", "jobtitle", "lifecyclestage"] as const)
      : object === "companies"
        ? (["name", "domain", "phone", "city", "industry", "website"] as const)
        : (["dealname", "amount", "dealstage", "pipeline", "closedate"] as const);
  for (const field of fields) {
    const raw = args[field];
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== "string") return { error: `Pass ${field} as text.` };
    const text = raw.trim();
    if (!text) continue;
    if (field === "email") {
      if (text.length > MAX_EMAIL || !text.includes("@")) return { error: "Pass a usable email." };
      properties.email = text;
      continue;
    }
    if (text.length > MAX_NAME) return { error: `The ${field} is too long.` };
    properties[field] = text;
  }
  if (!Object.keys(properties).length) {
    return { error: mode === "create" ? "Pass at least one property." : "Pass a property to update." };
  }
  if (mode === "create" && object === "contacts" && !properties.email && !properties.firstname && !properties.lastname) {
    return { error: "Pass an email, a first name, or a last name." };
  }
  if (mode === "create" && object === "companies" && !properties.name) {
    return { error: "Pass a company name." };
  }
  if (mode === "create" && object === "deals" && !properties.dealname) {
    return { error: "Pass a deal name." };
  }
  return { properties };
}

function readId(value: unknown): string | { error: string } {
  if (typeof value !== "string") return { error: "Pass an id." };
  const id = value.trim();
  if (!id || !/^\d{1,20}$/.test(id)) return { error: "Pass an id." };
  return id;
}

function optionalEmail(value: unknown): string | undefined | { error: string } {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") return { error: "Pass a usable email." };
  const email = value.trim();
  if (!email) return undefined;
  if (email.length > MAX_EMAIL || !email.includes("@")) return { error: "Pass a usable email." };
  return email;
}

function optionalAfter(value: unknown): string | undefined | { error: string } {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    const after = String(Math.trunc(value));
    if (after.length > MAX_AFTER) return { error: "Pass an after cursor from the previous page." };
    return after;
  }
  if (typeof value !== "string") return { error: "Pass an after cursor from the previous page." };
  const after = value.trim();
  if (!after) return undefined;
  if (after.length > MAX_AFTER || !/^[A-Za-z0-9._~+/-]+$/.test(after)) {
    return { error: "Pass an after cursor from the previous page." };
  }
  return after;
}

function readText(value: unknown, label: string, max: number, mode: "required"): string | { error: string } {
  if (value === undefined || value === null) return { error: `Pass the ${label}.` };
  if (typeof value !== "string") return { error: `Pass the ${label}.` };
  const text = value.trim();
  if (!text) return { error: `Pass the ${label}.` };
  if (text.length > max) return { error: `The ${label} is too long.` };
  return text;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function readError(response: Response): Promise<string> {
  if (response.status === 429 || response.status === 401) {
    await response.body?.cancel();
    return response.status === 429 ? "HubSpot is rate limiting this call." : "HubSpot refused the access token.";
  }
  const text = (await response.text()).slice(0, 2000);
  try {
    const body = JSON.parse(text) as { message?: unknown; error?: unknown };
    const message = typeof body.message === "string" ? body.message : typeof body.error === "string" ? body.error : "";
    if (message.trim() && !message.trim().startsWith("<")) return clean(message);
  } catch {
    const plain = text.replace(/\s+/g, " ").trim();
    if (plain && !plain.startsWith("<") && plain.length <= 200) return plain;
  }
  return `HubSpot returned ${response.status}.`;
}

function clean(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 200);
}

function failureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message === "HubSpot redirected the request.") return message;
  if (/timeout|timed out|aborted/i.test(message)) return "The request timed out.";
  return "The request failed.";
}

function seal(body: Record<string, unknown>, hidden: readonly string[]): string {
  let json = JSON.stringify(fit(body));
  for (const secret of hidden) {
    if (secret.length >= 8) json = json.split(secret).join("…");
  }
  return json;
}

function fit(body: Record<string, unknown>): Record<string, unknown> {
  let json = JSON.stringify(body);
  for (const key of HUBSPOT_OBJECTS) {
    const entries = body[key];
    if (!Array.isArray(entries)) continue;
    while (json.length > MAX_RESULT && entries.length > 0) {
      entries.pop();
      body.truncated = true;
      json = JSON.stringify(body);
    }
  }
  if (json.length > MAX_RESULT && body.properties && typeof body.properties === "object") {
    const props = body.properties as Record<string, string>;
    for (const key of Object.keys(props)) {
      if (json.length <= MAX_RESULT) break;
      if (props[key] && props[key].length > 40) {
        props[key] = props[key].slice(0, 40);
        body.truncated = true;
        json = JSON.stringify(body);
      }
    }
  }
  if (json.length > MAX_RESULT) return { error: "The result is too large.", truncated: true };
  return body;
}
