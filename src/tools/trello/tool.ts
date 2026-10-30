import { prefixedBinding } from "../instance-settings.ts";
import type { ToolPlugin, ToolSettingValue } from "../types.ts";
import { TRELLO_OPERATIONS, runTrello, type TrelloSecrets } from "./api.ts";

const TRELLO_PREFIX = "TRELLO_";

const tool: ToolPlugin = {
  key: "trello",
  name: "Trello",
  description:
    "Uses this Trello account when the person asks to list, find, read, or change a board, list, or card. Pass operation and the fields that operation needs. Returns a short JSON result.",
  parameters: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: TRELLO_OPERATIONS,
        description: "Lists return open items. archive closes a card.",
      },
      boardId: {
        type: "string",
        description: "Board id for list_lists, list_cards, search, create_list, and move_card.",
      },
      listId: {
        type: "string",
        description: "List id for list_cards, create_card, and move_card. list_cards uses this when both listId and boardId are set.",
      },
      cardId: {
        type: "string",
        description: "Card id for get_card, update_card, move_card, comment, and archive.",
      },
      name: {
        type: "string",
        description: "Name for create_card, update_card, and create_list.",
      },
      desc: {
        type: "string",
        description: "Description for create_card and update_card. An empty description clears it.",
      },
      due: {
        type: "string",
        description: "Due date for create_card and update_card, as YYYY-MM-DD.",
      },
      query: {
        type: "string",
        description: "Text for search.",
      },
      text: {
        type: "string",
        description: "Comment for comment.",
      },
    },
    required: ["operation"],
  },
  settings: [
    {
      type: "secret",
      key: "apiKey",
      label: "API key",
      description: "Name of a Worker secret that holds the Trello API key. It starts with TRELLO_. The value stays on the Worker.",
      prefix: TRELLO_PREFIX,
      default: "TRELLO_API_KEY",
    },
    {
      type: "secret",
      key: "token",
      label: "Token",
      description:
        "Name of a Worker secret that holds the member token from a Trello authorization. It starts with TRELLO_. The authorization needs read and write, and it does not expire. The value stays on the Worker.",
      prefix: TRELLO_PREFIX,
      default: "TRELLO_TOKEN",
    },
  ],
  code: `return fetch("https://api.trello.com/1" + path, {
  method,
  headers: {
    Authorization: 'OAuth oauth_consumer_key="' + apiKey + '", oauth_token="' + token + '"',
    Accept: "application/json",
    "Content-Type": "application/json",
  },
  body: payload ? JSON.stringify(payload) : undefined,
});`,
  run(args, env, values) {
    const secrets = resolveTrelloSecrets(env, values);
    if ("error" in secrets) return JSON.stringify({ error: secrets.error });
    return runTrello(args, secrets);
  },
};

function resolveTrelloSecrets(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
): TrelloSecrets | { error: string } {
  const apiKey = secretValue(env, values, "apiKey", "API key");
  if (typeof apiKey !== "string") return apiKey;
  const token = secretValue(env, values, "token", "Token");
  if (typeof token !== "string") return token;
  return { apiKey, token };
}

function secretValue(
  env: unknown,
  values: Record<string, ToolSettingValue> | undefined,
  key: string,
  label: string,
): string | { error: string } {
  const raw = values?.[key];
  const name = typeof raw === "string" ? raw : "";
  if (!name) return { error: `Name the ${label.toLowerCase()}.` };
  const value = prefixedBinding(env as object, name, TRELLO_PREFIX);
  if (typeof value !== "string" || !value.trim()) return { error: `${name} is not set on the Worker.` };
  return value.trim();
}

export default tool;
