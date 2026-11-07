# AGENTS.md

Instructions for the tool folders in this directory.

A tool is instantiable or private.

Instantiable tools are created from **New tool**:

- **New Code Tool** stores a record. The Build chat revises it. The source can also be edited and saved. Test runs the saved source. The Worker Loader runs its source in a separate Worker. That Worker receives the arguments and the named `TOOL_` secret values, and returns JSON. It has no other `env`, no D1, and no session. It can call fetch for an http or https URL. Do not `eval` that source in this process.
- **New API Tool** saves an instance of `http-request`. The host stays fixed. A `{name}` in the path, query, or body is an argument. Secrets are a list. Each name starts with `HTTP_`, and the value is sent on that header.
- **New PG Tool** saves an instance of `postgres`. It names one connection, a Hyperdrive binding or a Worker secret that starts with `POSTGRES_`.
- **New MCP Tool** saves an instance of `mcp_server`. It names an https URL. When the server asks for a bearer token, it names one Worker secret that starts with `MCP_`. A turn lists that server's tools, up to 40, and the model calls those. Test calls one of them.
- **New Dropbox Tool** saves an instance of `dropbox`. It names an app key, an app secret, and a refresh token. Each name starts with `DROPBOX_`. A new instance uses `DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, and `DROPBOX_REFRESH_TOKEN`. The values stay on the Worker. The steps to obtain them are in `dropbox/SECRETS.md`. A call refreshes an access token and uses it for that Dropbox account.
- **New Google Drive Tool** saves an instance of `drive`. It names a client id, a client secret, and a refresh token. Each name starts with `DRIVE_`. A new instance uses `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET`, and `DRIVE_REFRESH_TOKEN`. The values stay on the Worker. The steps to obtain them are in `drive/SECRETS.md`. A call refreshes an access token and uses it for that Google account. Sign-in stays on `openid`, `email`, and `profile`.
- **New Trello Tool** saves an instance of `trello`. It names an API key and a token. Each name starts with `TRELLO_`. A new instance uses `TRELLO_API_KEY` and `TRELLO_TOKEN`. The values stay on the Worker. The steps to obtain them are in `trello/SECRETS.md`. A call uses that key and token for that Trello member. The token does not expire.

Each instance gets a generated id. The id is not shown and is not edited. The model calls that id. An MCP server is selected as one tool, and the model calls the tools that server lists. The list shows the name. The template's own id is not offered.

Private tools are INTx Agents (`intx_agents`) and INTx Store (`intx_store`). They are not created from the menu. Their settings are read only. Neither is exposed to MCP. INTx Store is for apps only. An app calls it with scope app, keyed by the app id, or scope user, keyed by the app id and the signed-in person. The call does not send a user id. Agents do not get INTx Store; they use their private database. INTx Agents creates an agent and starts a turn for the person who called it. On an agent turn, and on an app that has checked it, INTx Agents also injects every same-owner agent with Function on as a direct tool. Without it, that agent or app cannot call other agents. A create that omits instructions uses the prompt saved in Settings. The new agent starts on the model saved there. Until that model is saved, it starts on the app/tools model. The Worker handles that call the same way it handles INTx Store. An agent's private SQLite database is not a tool in this folder. The turn calls it on that agent object. The chat table is created with that object, and the model cannot change or drop it.

A code tool's sidebar has Build, Test, Triggers, and Settings. The source in the main area is an editor. Save writes that source. It has no service. An API tool, a PG tool, an MCP server, a Dropbox tool, a Google Drive tool, and a Trello tool have Build, Test, Triggers, and Settings. A private tool has Settings only. It has no Build panel, no transform editor, and no Triggers tab. Triggers, on the other tools, sets the schedule, the API token, the webhook, Function, and MCP. Those tools call a service, then run follow-up code from the same editor. `data` is the service response. The default returns `data`. Build revises that follow-up, and Save writes it. Test runs the service, then the saved follow-up.

## What a folder is for

`http-request/`, `postgres/`, `mcp/`, `dropbox/`, `drive/`, and `trello/` are the instantiable templates. `agents/` and `app-store/` are private. Do not add a folder for a capability a code tool, an API tool, an MCP server, the Dropbox tool, the Google Drive tool, or the Trello tool can cover.

| Field | Role |
| --- | --- |
| `key` | The id inside this folder. A private tool keeps it. A template's key is not callable. An instance id is generated. |
| `name` | Label in Tools and in the agent tool list. |
| `description` | Tells the model when to call the tool. Write the condition, then what the tool returns. |
| `parameters` | Payload the model may send. `type` is `"object"`. |
| `code` | Illustrative source on a template or a private tool. It is not shown and it is not executed. A code tool's source is the editor. An instantiable tool that is not a code tool stores a follow-up, which runs after the service returns. A private tool has no follow-up. |
| `run` | The function INTx calls. `args` is the model's payload. The second argument is the Worker `env`. An instance passes its settings as the third argument. Return a JSON string. |
| `settings` | When set, the folder is a template. Agents call saved instances, not this key. |
| `private` | When true, the tool is listed and its settings are read only. |

A secret field stores a name. `run` reads `env` under that name. The name must start with the field's prefix. The value stays on the Worker. Add each name to `secrets.required` in the local `wrangler.jsonc`. Wrangler leaves a `.dev.vars` name off the Worker when it is not listed there.

## Practices

- Keep the platform generic.
- Treat `args` as untrusted. If a required value is missing or the wrong type, throw a short `Error`.
- Return JSON.
- Keep secrets out of `code`, `description`, logs, and the returned JSON.
- Do not log the payload or the result when they can contain personal data.
- Do not import the React UI.

## Check

From the repository root:

```bash
npm test
npm run build
```
