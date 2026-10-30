const API = "https://api.trello.com/1";
const MAX_RESULT = 12_000;
const MAX_NAME = 512;
const MAX_TEXT = 10_000;
const MAX_QUERY = 200;
const MAX_DESC = 4_000;
const LIST_LIMIT = 50;
const SEARCH_CARDS = 20;
const SEARCH_BOARDS = 10;
const BOARD_FIELDS = "name,closed,shortUrl,url";
const LIST_FIELDS = "name,closed";
const CARD_FIELDS = "name,closed,idList,idBoard,due,dueComplete,shortUrl,url";
const CARD_DETAIL_FIELDS = "name,desc,closed,idList,idBoard,due,dueComplete,shortUrl,url";

export const TRELLO_OPERATIONS = [
  "list_boards",
  "list_lists",
  "list_cards",
  "get_card",
  "search",
  "create_card",
  "update_card",
  "move_card",
  "comment",
  "archive",
  "create_list",
] as const;

const OPERATIONS = new Set<string>(TRELLO_OPERATIONS);

export type TrelloSecrets = {
  apiKey: string;
  token: string;
};

type TrelloCall = {
  method: "GET" | "POST" | "PUT";
  path: string;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
  kind: "boards" | "lists" | "cards" | "card" | "search" | "comment" | "list";
  text?: string;
};

type Board = { id: string; name: string; closed?: boolean; url?: string };
type List = { id: string; name: string; closed?: boolean };
type Card = {
  id: string;
  name: string;
  closed?: boolean;
  listId?: string;
  boardId?: string;
  due?: string;
  dueComplete?: boolean;
  url?: string;
  desc?: string;
  truncated?: boolean;
};

export async function runTrello(
  args: Record<string, unknown>,
  secrets: TrelloSecrets,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const hidden = [secrets.apiKey, secrets.token].filter((value) => value.length >= 8);
  const built = buildCall(args);
  if ("error" in built) return seal({ error: built.error }, hidden);
  if (!usable(secrets.apiKey)) return seal({ error: "The API key is not usable." }, hidden);
  if (!usable(secrets.token)) return seal({ error: "The token is not usable." }, hidden);
  try {
    const response = await send(built.call, secrets, fetchImpl);
    return seal(await readResult(built.call, response), hidden);
  } catch (error) {
    return seal({ error: failureMessage(error) }, hidden);
  }
}

function buildCall(args: Record<string, unknown>): { call: TrelloCall } | { error: string } {
  const operation = typeof args.operation === "string" ? args.operation.trim() : "";
  if (!OPERATIONS.has(operation)) return { error: "Pass an operation." };
  if (operation === "list_boards") {
    return { call: { method: "GET", path: "/members/me/boards", query: { filter: "open", fields: BOARD_FIELDS }, kind: "boards" } };
  }
  if (operation === "list_lists") {
    const boardId = readId(args.boardId, "a board id");
    if (typeof boardId !== "string") return boardId;
    return {
      call: {
        method: "GET",
        path: `/boards/${boardId}/lists`,
        query: { filter: "open", fields: LIST_FIELDS },
        kind: "lists",
      },
    };
  }
  if (operation === "list_cards") {
    const listId = optionalId(args.listId, "a list id");
    if (typeof listId !== "string" && listId !== undefined) return listId;
    const boardId = optionalId(args.boardId, "a board id");
    if (typeof boardId !== "string" && boardId !== undefined) return boardId;
    if (listId) {
      return {
        call: {
          method: "GET",
          path: `/lists/${listId}/cards`,
          query: { filter: "open", fields: CARD_FIELDS },
          kind: "cards",
        },
      };
    }
    if (boardId) {
      return {
        call: {
          method: "GET",
          path: `/boards/${boardId}/cards`,
          query: { filter: "open", fields: CARD_FIELDS },
          kind: "cards",
        },
      };
    }
    return { error: "Pass a list id or a board id." };
  }
  if (operation === "get_card") {
    const cardId = readId(args.cardId, "a card id");
    if (typeof cardId !== "string") return cardId;
    return { call: { method: "GET", path: `/cards/${cardId}`, query: { fields: CARD_DETAIL_FIELDS }, kind: "card" } };
  }
  if (operation === "search") {
    const query = readText(args.query, "search text", MAX_QUERY, "required");
    if (typeof query !== "string") return query;
    const boardId = optionalId(args.boardId, "a board id");
    if (typeof boardId !== "string" && boardId !== undefined) return boardId;
    const params: Record<string, string> = {
      query,
      modelTypes: "cards,boards",
      cards_limit: String(SEARCH_CARDS),
      boards_limit: String(SEARCH_BOARDS),
      card_fields: CARD_FIELDS,
      board_fields: BOARD_FIELDS,
      partial: "true",
    };
    if (boardId) params.idBoards = boardId;
    return { call: { method: "GET", path: "/search", query: params, kind: "search" } };
  }
  if (operation === "create_card") {
    const listId = readId(args.listId, "a list id");
    if (typeof listId !== "string") return listId;
    const name = readText(args.name, "card name", MAX_NAME, "required");
    if (typeof name !== "string") return name;
    const desc = readText(args.desc, "description", MAX_TEXT, "clear");
    if (typeof desc !== "string" && desc !== undefined) return desc;
    const due = optionalDue(args.due);
    if (typeof due !== "string" && due !== undefined) return due;
    const body: Record<string, unknown> = { idList: listId, name, pos: "bottom" };
    if (desc !== undefined) body.desc = desc;
    if (due !== undefined) body.due = due;
    return { call: { method: "POST", path: "/cards", body, kind: "card" } };
  }
  if (operation === "update_card") {
    const cardId = readId(args.cardId, "a card id");
    if (typeof cardId !== "string") return cardId;
    const name = readText(args.name, "card name", MAX_NAME, "optional");
    if (typeof name !== "string" && name !== undefined) return name;
    const desc = readText(args.desc, "description", MAX_TEXT, "clear");
    if (typeof desc !== "string" && desc !== undefined) return desc;
    const due = optionalDue(args.due);
    if (typeof due !== "string" && due !== undefined) return due;
    if (name === undefined && desc === undefined && due === undefined) {
      return { error: "Pass a name, a description, or a due date." };
    }
    const body: Record<string, unknown> = {};
    if (name !== undefined) body.name = name;
    if (desc !== undefined) body.desc = desc;
    if (due !== undefined) body.due = due;
    return { call: { method: "PUT", path: `/cards/${cardId}`, body, kind: "card" } };
  }
  if (operation === "move_card") {
    const cardId = readId(args.cardId, "a card id");
    if (typeof cardId !== "string") return cardId;
    const listId = readId(args.listId, "a list id");
    if (typeof listId !== "string") return listId;
    const boardId = optionalId(args.boardId, "a board id");
    if (typeof boardId !== "string" && boardId !== undefined) return boardId;
    const body: Record<string, unknown> = { idList: listId };
    if (boardId) body.idBoard = boardId;
    return { call: { method: "PUT", path: `/cards/${cardId}`, body, kind: "card" } };
  }
  if (operation === "comment") {
    const cardId = readId(args.cardId, "a card id");
    if (typeof cardId !== "string") return cardId;
    const text = readText(args.text, "comment", MAX_TEXT, "required");
    if (typeof text !== "string") return text;
    return { call: { method: "POST", path: `/cards/${cardId}/actions/comments`, body: { text }, kind: "comment", text } };
  }
  if (operation === "archive") {
    const cardId = readId(args.cardId, "a card id");
    if (typeof cardId !== "string") return cardId;
    return { call: { method: "PUT", path: `/cards/${cardId}`, body: { closed: true }, kind: "card" } };
  }
  const boardId = readId(args.boardId, "a board id");
  if (typeof boardId !== "string") return boardId;
  const name = readText(args.name, "list name", MAX_NAME, "required");
  if (typeof name !== "string") return name;
  return { call: { method: "POST", path: "/lists", body: { name, idBoard: boardId, pos: "bottom" }, kind: "list" } };
}

function usable(value: string): boolean {
  return value.length >= 8 && value.length <= 256 && /^[A-Za-z0-9._~-]+$/.test(value);
}

async function send(call: TrelloCall, secrets: TrelloSecrets, fetchImpl: typeof fetch): Promise<Response> {
  const headers = new Headers({
    Authorization: authorization(secrets),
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
  return trelloFetch(fetchImpl, endpoint(call), init);
}

function authorization(secrets: TrelloSecrets): string {
  return `OAuth oauth_consumer_key="${secrets.apiKey}", oauth_token="${secrets.token}"`;
}

function endpoint(call: TrelloCall): string {
  const url = new URL(`${API}${call.path}`);
  if (url.origin !== "https://api.trello.com") throw new Error("Trello redirected the request.");
  for (const [key, value] of Object.entries(call.query ?? {})) url.searchParams.set(key, value);
  return url.toString();
}

async function trelloFetch(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const response = await fetchImpl(url, { ...init, redirect: "manual" });
  if (response.type === "opaqueredirect" || response.status === 0 || (response.status >= 300 && response.status < 400)) {
    await response.body?.cancel();
    throw new Error("Trello redirected the request.");
  }
  return response;
}

async function readResult(call: TrelloCall, response: Response): Promise<Record<string, unknown>> {
  if (!response.ok) return { error: await readError(response) };
  const body = await readJson(response);
  if (call.kind === "boards") return collection(body, "boards", boardFrom, LIST_LIMIT);
  if (call.kind === "lists") return collection(body, "lists", listFrom, LIST_LIMIT);
  if (call.kind === "cards") return collection(body, "cards", (item) => cardFrom(item, false), LIST_LIMIT);
  if (call.kind === "search") return searchFrom(body);
  if (call.kind === "comment") {
    const comment = commentFrom(body, call.text ?? "");
    if (!comment) return { error: "Trello returned an unexpected result." };
    return comment;
  }
  if (call.kind === "list") {
    const list = listFrom(body);
    if (!list) return { error: "Trello returned an unexpected result." };
    return list;
  }
  const card = cardFrom(body, true);
  if (!card) return { error: "Trello returned an unexpected result." };
  return card;
}

function collection<T extends Record<string, unknown>>(
  body: unknown,
  key: string,
  map: (value: unknown) => T | null,
  limit: number,
): Record<string, unknown> {
  if (!Array.isArray(body)) return { error: "Trello returned an unexpected result." };
  const items = body.map(map).filter((item): item is T => item !== null);
  const truncated = items.length > limit;
  return { [key]: truncated ? items.slice(0, limit) : items, ...(truncated ? { truncated: true } : {}) };
}

function searchFrom(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Trello returned an unexpected result." };
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.cards)) return { error: "Trello returned an unexpected result." };
  const cards = record.cards.map((item) => cardFrom(item, false)).filter((item): item is Card => item !== null).slice(0, SEARCH_CARDS);
  const boards = Array.isArray(record.boards)
    ? record.boards.map(boardFrom).filter((item): item is Board => item !== null).slice(0, SEARCH_BOARDS)
    : [];
  const truncated = cards.length < record.cards.length || (Array.isArray(record.boards) && boards.length < record.boards.length);
  return { cards, boards, ...(truncated ? { truncated: true } : {}) };
}

function boardFrom(value: unknown): Board | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id : "";
  const name = clip(typeof record.name === "string" ? record.name : "", MAX_NAME);
  if (!id) return null;
  const board: Board = { id, name };
  if (typeof record.closed === "boolean") board.closed = record.closed;
  const url = trelloUrl(record.shortUrl) ?? trelloUrl(record.url);
  if (url) board.url = url;
  return board;
}

function listFrom(value: unknown): List | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id : "";
  const name = clip(typeof record.name === "string" ? record.name : "", MAX_NAME);
  if (!id) return null;
  const list: List = { id, name };
  if (typeof record.closed === "boolean") list.closed = record.closed;
  return list;
}

function cardFrom(value: unknown, withDesc: boolean): Card | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id : "";
  const name = clip(typeof record.name === "string" ? record.name : "", MAX_NAME);
  if (!id) return null;
  const card: Card = { id, name };
  if (typeof record.closed === "boolean") card.closed = record.closed;
  if (typeof record.idList === "string" && record.idList) card.listId = record.idList;
  if (typeof record.idBoard === "string" && record.idBoard) card.boardId = record.idBoard;
  if (typeof record.due === "string" && record.due) card.due = record.due;
  if (typeof record.dueComplete === "boolean") card.dueComplete = record.dueComplete;
  const url = trelloUrl(record.shortUrl) ?? trelloUrl(record.url);
  if (url) card.url = url;
  if (withDesc && typeof record.desc === "string" && record.desc) {
    if (record.desc.length > MAX_DESC) {
      card.desc = record.desc.slice(0, MAX_DESC);
      card.truncated = true;
    } else {
      card.desc = record.desc;
    }
  }
  return card;
}

function commentFrom(body: unknown, sent: string): Record<string, unknown> | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id : "";
  if (!id) return null;
  const data = record.data && typeof record.data === "object" ? (record.data as Record<string, unknown>) : {};
  const raw = typeof data.text === "string" ? data.text : sent;
  const card = data.card && typeof data.card === "object" ? (data.card as Record<string, unknown>) : {};
  const cardId = typeof card.id === "string" ? card.id : "";
  const date = typeof record.date === "string" ? record.date : "";
  const text = raw.length > MAX_DESC ? raw.slice(0, MAX_DESC) : raw;
  return {
    id,
    ...(cardId ? { cardId } : {}),
    text,
    ...(date ? { date } : {}),
    ...(raw.length > MAX_DESC ? { truncated: true } : {}),
  };
}

function readId(value: unknown, label: string): string | { error: string } {
  const id = optionalId(value, label);
  if (id === undefined) return { error: `Pass ${label}.` };
  return id;
}

function optionalId(value: unknown, label: string): string | undefined | { error: string } {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") return { error: `Pass ${label}.` };
  const id = value.trim();
  if (!id) return undefined;
  if (/^[a-f0-9]{24}$/i.test(id) || /^[A-Za-z0-9]{8}$/.test(id)) return id;
  return { error: `Pass ${label}.` };
}

function readText(value: unknown, label: string, max: number, mode: "required"): string | { error: string };
function readText(
  value: unknown,
  label: string,
  max: number,
  mode: "optional" | "clear",
): string | undefined | { error: string };
function readText(
  value: unknown,
  label: string,
  max: number,
  mode: "required" | "optional" | "clear",
): string | undefined | { error: string } {
  if (value === undefined || value === null) {
    if (mode === "required") return { error: `Pass the ${label}.` };
    return undefined;
  }
  if (typeof value !== "string") return { error: `Pass the ${label}.` };
  const text = value.trim();
  if (!text) {
    if (mode === "clear") return "";
    if (mode === "optional") return undefined;
    return { error: `Pass the ${label}.` };
  }
  if (text.length > max) return { error: `The ${label} is too long.` };
  return text;
}

function optionalDue(value: unknown): string | undefined | { error: string } {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") return { error: "Pass a due date as YYYY-MM-DD." };
  const due = value.trim();
  if (!due) return undefined;
  if (!validDue(due)) return { error: "Pass a due date as YYYY-MM-DD." };
  return due;
}

function validDue(due: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.exec(due);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] ? Number(match[4]) : 0;
  const minute = match[5] ? Number(match[5]) : 0;
  const second = match[6] ? Number(match[6]) : 0;
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

function trelloUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return undefined;
    if (url.hostname !== "trello.com" && url.hostname !== "www.trello.com") return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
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
    return response.status === 429 ? "Trello is rate limiting this call." : "Trello refused the token.";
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
  return `Trello returned ${response.status}.`;
}

function clean(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 200);
}

function failureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message === "Trello redirected the request.") return message;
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
  for (const key of ["cards", "boards", "lists"]) {
    const entries = body[key];
    if (!Array.isArray(entries)) continue;
    while (json.length > MAX_RESULT && entries.length > 0) {
      entries.pop();
      body.truncated = true;
      json = JSON.stringify(body);
    }
  }
  if (json.length > MAX_RESULT && typeof body.desc === "string") {
    body.desc = body.desc.slice(0, MAX_DESC);
    body.truncated = true;
    json = JSON.stringify(body);
  }
  if (json.length > MAX_RESULT && typeof body.text === "string") {
    body.text = body.text.slice(0, MAX_DESC);
    body.truncated = true;
    json = JSON.stringify(body);
  }
  if (json.length > MAX_RESULT) return { error: "The result is too large.", truncated: true };
  return body;
}
