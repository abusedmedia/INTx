# AGENTS.md

Instructions for the tool folders in this directory.

A tool is instantiable or private. A workflow is not a tool folder. Workflows are their own section and call enabled tools.

Instantiable tools are created from **New tool**:

- **New Code Tool** stores a record. The Build chat revises it. The source can also be edited and saved. Test runs the saved source. The Worker Loader runs its source in a separate Worker. That Worker receives the arguments and the named `TOOL_` secret values, and returns JSON. It has no other `env`, no D1, and no session. It can call fetch for an http or https URL. Do not `eval` that source in this process.
- **New API Tool** saves an instance of `http-request`. The host stays fixed. A `{name}` in the path, query, or body is a required argument. A `{name?}` in the query is optional; omit the argument to leave that query parameter out. Secrets are a list. Each name starts with `HTTP_`, and the value is sent on that header.
- **New PG Tool** saves an instance of `postgres`. It names one connection, a Hyperdrive binding or a Worker secret that starts with `POSTGRES_`.
- **New Browser Tool** saves an instance of `browser`. It uses the Worker `BROWSER` binding (Browser Run). There is no Worker secret. A call opens one https URL, or http for localhost. operation is markdown, content, scrape, links, screenshot, pdf, snapshot, json, or accessibilityTree. The steps to add the binding are in `browser/SECRETS.md`. When the binding is missing, Tools hides New Browser.
- **New Artifacts Tool** saves an instance of `artifacts`. It uses the Worker `ARTIFACTS` binding. There is no Worker secret. The instance is one Git repository. Sharing starts as Shared: one repository for every caller. Personal keeps one repository per person, forked from the shared repository on first use. A tool Schedule or API call has no person, so Personal returns an error. An agent schedule or API call uses the agent owner. Access starts as read and write. Read only refuses writes. The repository name is assigned when the tool is created. Import URL is an optional https git remote used by importRemote while the repository has no commits. The steps to add the binding are in `artifacts/SECRETS.md`. When the binding is missing, Tools hides New Artifacts.
- **New MCP Tool** saves an instance of `mcp_server`. It names an https URL. When the server asks for a bearer token, it names one Worker secret that starts with `MCP_`. When the server asks for OAuth, Connect opens that server's sign-in. Account starts as Shared: one grant for the tool, connected by someone who can edit Tools. Personal keeps one grant per person. The refresh token is encrypted with `SESSION_SECRET`. A call sends the access token and refreshes it when it expires. A named bearer secret is used instead of that sign-in. A turn lists that server's tools, up to 40, and the model calls those. When a personal or shared OAuth account is not connected, the turn offers the server itself and the result asks for a connection. Test calls one of them.
- **New Dropbox Tool** saves an instance of `dropbox`. It names an app key, an app secret, and a refresh token. Each name starts with `DROPBOX_`. A new instance uses `DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, and `DROPBOX_REFRESH_TOKEN`. The values stay on the Worker. The steps to obtain them are in `dropbox/SECRETS.md`. A call refreshes an access token and uses it for that Dropbox account.
- **New Google Drive Tool** saves an instance of `drive`. It names a client id and a client secret. Each name starts with `DRIVE_`. A new instance uses `DRIVE_CLIENT_ID` and `DRIVE_CLIENT_SECRET`. Account starts as Shared. Connect stores an encrypted refresh token for the shared subject or for that person. A shared account can name an optional refresh token until someone connects. Personal does not use that secret. The values stay on the Worker. The steps to obtain them are in `drive/SECRETS.md`. A call refreshes an access token and uses it for that Google account. The scope is `https://www.googleapis.com/auth/drive`. Sign-in stays on `openid`, `email`, and `profile`.
- **New Google Sheets Tool** saves an instance of `sheets`. It names a client id and a client secret. Each name starts with `SHEETS_`. A new instance uses `SHEETS_CLIENT_ID` and `SHEETS_CLIENT_SECRET`. Account starts as Shared. Connect stores an encrypted refresh token. A shared account can name an optional refresh token until someone connects. Write starts off; Settings can turn it on for write and append. Connect again after turning Write on. The values stay on the Worker. The steps to obtain them are in `sheets/SECRETS.md`. Read-only needs `https://www.googleapis.com/auth/spreadsheets.readonly`. Write needs `https://www.googleapis.com/auth/spreadsheets`. A call refreshes an access token and uses it for that Google account. Sign-in stays on `openid`, `email`, and `profile`.
- **New Google Docs Tool** saves an instance of `docs`. It names a client id and a client secret. Each name starts with `DOCS_`. A new instance uses `DOCS_CLIENT_ID` and `DOCS_CLIENT_SECRET`. Account starts as Shared. Connect stores an encrypted refresh token. A shared account can name an optional refresh token until someone connects. Write starts off; Settings can turn it on for write and append. Connect again after turning Write on. The values stay on the Worker. The steps to obtain them are in `docs/SECRETS.md`. Read-only needs `https://www.googleapis.com/auth/documents.readonly`. Write needs `https://www.googleapis.com/auth/documents`. A call refreshes an access token and uses it for that Google account. Sign-in stays on `openid`, `email`, and `profile`.
- **New Gmail Tool** saves an instance of `gmail`. It names a client id and a client secret. Each name starts with `GMAIL_`. A new instance uses `GMAIL_CLIENT_ID` and `GMAIL_CLIENT_SECRET`. Account starts as Personal. Shared uses one mailbox. Drafts start off. The values stay on the Worker. The steps to obtain them are in `gmail/SECRETS.md`. Connect stores an encrypted refresh token for the shared subject or for that person. Search and read need `https://www.googleapis.com/auth/gmail.readonly`. Drafts also need `https://www.googleapis.com/auth/gmail.compose`. Sign-in stays on `openid`, `email`, and `profile`.
- **New Trello Tool** saves an instance of `trello`. It names an API key and a token. Each name starts with `TRELLO_`. A new instance uses `TRELLO_API_KEY` and `TRELLO_TOKEN`. The values stay on the Worker. The steps to obtain them are in `trello/SECRETS.md`. A call uses that key and token for that Trello member. The token does not expire.
- **New HubSpot Tool** saves an instance of `hubspot`. It names an access token and a client token. Each name starts with `HUBSPOT_`. A new instance uses `HUBSPOT_ACCESS_TOKEN` and `HUBSPOT_CLIENT_TOKEN`. The values stay on the Worker. The steps to obtain them are in `hubspot/SECRETS.md`. A call uses the access token for that HubSpot account. The client token stays on the Worker and is not sent on those calls.
- **New INTx Bridge** saves an instance of `intx_bridge`. Settings picks one surface: Current User, Agents, Apps, Tools, Agent Activity, App Activity, Tool Activity, App Source, or Send Email. Current User returns the signed-in person's id, email, name, admin flag, createdAt, lastLoginAt, lastAccessAt, groups, open sections, and sections they may edit. Agents lists the agents that person can open. Apps lists those apps with folder, starred, public, and input model. Tools lists enabled instantiable tools on the deployment. Agent Activity lists recent runs of agents that person owns, including model, tokens, and cost when recorded. App Activity lists opens of apps that person owns. Tool Activity lists recent calls of enabled tools. App Source returns one app's component source plus provider, model, input model, and checked tools and agents. Send Email sends one message from the `EMAIL_FROM` Worker var through the `EMAIL` binding. That address must be on a domain configured in Email Routing. On the Workers Free plan the recipient must be a verified destination address. On Workers Paid the recipient can be any address: 3,000 emails a month are included, then $0.35 per 1,000. Mail to a verified destination address stays free on either plan. The person comes from the call context, not from arguments. Send Email does not need a person. Agent Activity, App Activity, Tool Activity, and App Source also need the Activities section for that person. On an agent schedule or API turn, person-scoped surfaces use the agent owner; Activities still lists those runs as Schedule or API with no launcher person. A tool's own Schedule or API trigger has no person; person-scoped surfaces then return an error. Tools still reads the deployment. It has no Worker secrets.

Each instance gets a generated id. The id is not shown and is not edited. The model calls that id. An MCP server is selected as one tool, and the model calls the tools that server lists. The list shows the name. The template's own id is not offered.

## Google Connect (Gmail, Drive, Sheets, Docs)

Operator setup lives in [GOOGLE-OAUTH.md](GOOGLE-OAUTH.md). Summary:

- **Connect** needs a **Web application** OAuth client per sign-in client you use, with redirect `https://<host>/oauth/google/callback` for Drive, Sheets, and Docs, and `/oauth/gmail/callback` for Gmail. **Desktop app** clients are only for the optional Worker `*_REFRESH_TOKEN` path (shared, until someone Connects).
- The Worker uses **separate secret names** per tool (`DRIVE_CLIENT_ID`, `SHEETS_CLIENT_ID`, …). The **values** can all be the same Google Web client id and secret if that client has the APIs and redirect URIs configured.
- After creating the client: enable the APIs, set Audience / test users, add redirect URIs, set `SESSION_SECRET` and client secrets on the Worker, add names to `secrets.required`, then **Connect** in INTx. Sheets and Docs need **Connect again** after Write is turned on.

INTx Agents (`intx_agents`) is a private channel. It is not listed in Tools and is not a checkbox on an agent or app. It is not exposed to MCP. Calling other agents uses the Agents checklist on the agent or app. INTx Agents stays an internal channel. An agent's private SQLite database is not a tool in this folder. The turn calls it on that agent object. The chat table is created with that object, and the model cannot change or drop it. Apps persist state through granted agent database calls, not a separate store tool.

A code tool's sidebar has Build, Test, Triggers, and Settings. The source in the main area is an editor. Save writes that source. It has no service. An API tool, a PG tool, a Browser tool, an Artifacts tool, a Dropbox tool, a Google Drive tool, a Google Sheets tool, a Google Docs tool, a Gmail tool, a Trello tool, a HubSpot tool, and an INTx Bridge have Build, Test, Presets (while Editing is on), Triggers, and Settings. An MCP server has Build, Test, Triggers, and Settings (no Presets). Private channels stay off the Tools list. Triggers, on the other tools, sets the schedule, the API token, the webhook, and MCP. Those tools call a service, then run follow-up code from the same editor. `data` is the service response. The default returns `data`. Build revises that follow-up, and Save writes it. Test runs the service, then the saved follow-up.

## What a folder is for

`http-request/`, `postgres/`, `browser/`, `artifacts/`, `mcp/`, `dropbox/`, `drive/`, `sheets/`, `docs/`, `gmail/`, `trello/`, `hubspot/`, and `bridge/` are the instantiable templates. `agents/` is private. Do not add a folder for a capability a code tool, an API tool, an MCP server, the Browser tool, the Artifacts tool, the Dropbox tool, the Google Drive tool, the Google Sheets tool, the Google Docs tool, the Gmail tool, the Trello tool, the HubSpot tool, or an INTx Bridge can cover.

| Field | Role |
| --- | --- |
| `key` | The id inside this folder. A private tool keeps it. A template's key is not callable. An instance id is generated. |
| `name` | Label in Tools and in the agent tool list. |
| `description` | Tells the model when to call the tool. Write the condition, then what the tool returns. |
| `parameters` | Payload the model may send. `type` is `"object"`. |
| `code` | Illustrative source on a template or a private tool. It is not shown and it is not executed. A code tool's source is the editor. An instantiable tool that is not a code tool stores a follow-up, which runs after the service returns. A private tool has no follow-up. |
| `run` | The function INTx calls. `args` is the model's payload. The second argument is the Worker `env`. An instance passes its settings as the third argument. An optional fourth argument is call context (`userId` when a person started the call). Return a JSON string. |
| `settings` | When set, the folder is a template. Agents call saved instances, not this key. |
| `private` | When true, the tool is a private channel and is hidden from Tools and pickers. |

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
