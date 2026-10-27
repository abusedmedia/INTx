# AGENTS.md

Instructions for the tool folders in this directory.

A tool is instantiable or private.

Instantiable tools are created from **New tool**:

- **New Code Tool** stores a record. The Build chat revises it. The Worker Loader runs its source in a separate Worker. That Worker receives the arguments and the named `TOOL_` secret values, and returns JSON. It has no other `env`, no D1, and no session. It can call fetch for an http or https URL. Do not `eval` that source in this process.
- **New API Tool** saves an instance of `http-request`. The host stays fixed. A `{name}` in the path, query, or body is an argument. Secrets are a list. Each name starts with `HTTP_`, and the value is sent on that header.
- **New PG Tool** saves an instance of `postgres`. It names one connection, a Hyperdrive binding or a Worker secret that starts with `POSTGRES_`.
- **New MCP Tool** saves an instance of `mcp_server`. It names an https URL. When the server asks for a bearer token, it names one Worker secret that starts with `MCP_`. A turn lists that server's tools, up to 40, and the model calls those. Test calls one of them.

Each instance gets a generated id. The id is not shown and is not edited. The model calls that id. An MCP server is selected as one tool, and the model calls the tools that server lists. The list shows the name. The template's own id is not offered.

Private tools are INTx Agents (`intx_agents`) and INTx Store (`intx_store`). They are not created from the menu. Their settings are read only. Neither is exposed to MCP. INTx Agents creates an agent and starts a turn for the person who called it. The Worker handles that call the same way it handles INTx Store. An agent's private SQLite database is not a tool in this folder. The turn calls it on that agent object. The chat table is created with that object, and the model cannot change or drop it.

A code tool's sidebar has Build, Test, and Settings. An API tool, a PG tool, and an MCP server have Test and Settings. A private tool has Settings only.

## What a folder is for

`http-request/`, `postgres/`, and `mcp/` are the instantiable templates. `agents/` and `interface-store/` are private. Do not add a folder for a capability a code tool, an API tool, or an MCP server can cover.

| Field | Role |
| --- | --- |
| `key` | The id inside this folder. A private tool keeps it. A template's key is not callable. An instance id is generated. |
| `name` | Label in Tools and in the agent tool list. |
| `description` | Tells the model when to call the tool. Write the condition, then what the tool returns. |
| `parameters` | Payload the model may send. `type` is `"object"`. |
| `code` | Source shown for the selected tool. It is not executed. |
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
