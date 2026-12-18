# AGENTS.md

Instructions for coding agents working in this repository.

## What this repo is

INTx is an open-source platform for agents. It stays generic. Cloudflare is the deployment platform. Google is the auth mechanism: a person signs in with Google. INTx groups decide which agents that person can open. The agent's interface is its chat, including widgets and apps named in replies. It has no separate share list. The people who can open the agent can open its chat. Sharing on the agent is Shared (one chat, one private database, and one file repository) or Personal (one of each per person; a personal file repository starts empty). The name, instructions, model, tools, workflows, agents, triggers, database calls, and file calls stay on the agent.

Files in `internal/` are raw notes and use cases. They do not narrow the product. The README and this file are the spec. When they disagree with a note, follow the README and this file. The README is the product overview; this file is the coding spec.

## How to work here

- Read this file and the README before adding code.
- Write repo text in English, including notes in `internal/`.
- Keep the platform generic. A use case in `internal/` can exercise a feature. It does not rename the product or decide the domain model.
- Keep a change small enough to explain: what it owns, what it reads, and what it writes.
- Match the style of the file you are editing.
- Name every new OAuth scope in the change, and request it when the feature needs it.
- Keep secrets out of the repo. Commit example config only. A real account id, OAuth client, or tool credential stays in local Wrangler config, `.dev.vars`, or Wrangler secrets.
- Keep `package.json` scripts generic. Do not add install-specific or customer-named npm scripts. Extra Wrangler environments use `CLOUDFLARE_ENV`, `wrangler --env`, and optionally `scripts/cloudflare-env.local.mjs` (gitignored; copy from `scripts/cloudflare-env.example.mjs`).
- Keep tool credentials and Google refresh tokens out of logs, traces, prompts, and the client.
- Never open a browser to test. Testing the app is a manual activity for the person working in this repo. Verify with `npm test`, `npm run build`, and by reading the change.

## What to leave alone

- Leave a use case's nouns out of the public docs and out of the schema.
- Leave the agent's audience on the agent. A group grant is access to that agent, not a second share list on its chat.
- Do not read Google Workspace groups or request a directory scope.
- Do not give an app frame the parent origin, the session, or the app bundle. The frame's React, Mantine, and ECharts runtime is a separate asset.
- Do not pick a mail transport, an install-kind rule, or a tool-grant subject except in a change about that choice.
- Keep per-agent Google accounts, service accounts, and domain-wide delegation out until a change asks for that path.
- Keep `internal/` as working notes. Public behavior belongs in the README.
- Do not start the dev server to click through the UI, and do not drive a browser against it.

## Open

These are named so a later change can pick them. Do not invent a default while doing other work.

- How a deployment tells a personal Google install from an organization install.
- Whose membership limits tools on a chat, a schedule, an API call, or a function call.

## Done means

A change is done when it fits these decisions, secrets stay out of the repo, and the README still describes the generic platform.

## Decisions already made

### Auth and branding

- Google OAuth only. No password store, no second user directory. Sign-in proceeds only when Settings → Users lists that email.
- Login scopes: `openid`, `email`, `profile`. Ask for a further scope when a capability needs it.
- Worker vars, not edited in Settings: `ACCENT_COLOR` (Mantine accent; default red), `LIVE_DICTATION` (`true` offers Live Nova-3), `COMPANY_NAME` (title and header; empty → INTx), `COMPANY_LOGO` (URL or asset; empty → name only), `AGENT_TURN_CONCURRENCY` (positive integer caps top-level agent turns; empty or `0` means no cap).
- `EMAIL_FROM` is the Send Email bridge From address. It must be on an Email Routing domain. Empty means that bridge cannot send.

### Mac companion

Menu-bar capture app. Sign-in opens `/auth/login` with a loopback or `intx://` `redirect_uri` and `state`; the callback returns the session id once. Session lives in the Keychain. API calls send `x-intx-session` (same header as the Chrome extension). Speech is transcribed on the Mac. A hotkey posts one chat message to the chosen desk agent, with focused selection and optional screen text as document chips when they are long. That agent routes through its Agents checklist. The companion does not keep the microphone open and does not watch the screen until asked.

### Agents and turns

An agent is an id. One Agents SDK Durable Object exists per person and agent. Object name: `ownerId:agentId`. A personal chat for someone other than the owner adds `:personId`. Changing sharing leaves existing chats where they are.

- Chat, schedule, API, function, app, and MCP calls start the same turn on that object. An MCP call does not add a chat message.
- An app database call does not start a turn. It runs one named statement saved on that agent and returns the saved output. The page passes the call name; one unnamed call still runs when the name is omitted.
- An app file call does not start a turn. It runs one named file operation saved on that agent. The page passes the call name with `intx.callAgentFiles`. A public page cannot call one.
- A person who can open the app can run a checked tool, a turn of a checked agent, a checked agent's database call, or a checked agent's file call, without those items granted on the group or their sections open.
- Rows stay in that agent's database. On a personal agent they stay with the caller, or with the owner when there is no person. Schedule, API, and a public page use the owner's database. A public page cannot call a database.
- The turn is a Workflow. It reads the agent and the input from D1; chat and schedule also read messages from the object. It finishes after the caller disconnects. `schedule()` only starts the turn.
- `AGENT_TURN_CONCURRENCY` limits how many top-level turns (chat, schedule, API, MCP, app) run at once. `function` does not count, and the parent keeps its slot while a child runs. When the cap is full, the run is stored as `queued` and the chat input is already saved. The next finish starts the oldest queued run. One Durable Object, `AgentTurnGate`, holds the active ids and the wait list (at most 100). A full wait list refuses the turn. Stop removes a queued run. Activities shows Queued. Empty or `0` leaves the deployment uncapped. The var is not part of promotion.
- Runs, turns, tool calls, timing, tokens, and cost stay in D1. Activities reads those runs. INTx leaves the object database off the app. Durable Objects Data Studio opens it for the PlatformAgent namespace.

### Agent database and documents

The object keeps a private SQLite database. Creating it creates the chat table (messages; on a reply, tool steps and reasoning). The model cannot change or drop that table. The private database is on every turn.

- The turn can create and change its own tables, write rows, query them, and includes that schema. Names starting with `cf_`, `_cf_`, `sqlite_`, `__`, or `pragma` are refused.
- Pasted chat documents live in a reserved table. The model reads a slice with `document_read` (private; not listed in Tools; not exposed to MCP) and cannot change or drop that table.
- First open copies D1 messages onto the object. Opening loads the latest; Load older messages prepends the next page. Those rows stay in D1 so an incomplete run can still show tool steps.
- Owner-created tables are created empty on another person's database the next time they use it. Rows are not copied. A later change to a table that person already has stays on their database.
- The Database panel shows custom private tables and columns (reserved chat and platform tables stay out). The owner saves database calls: name, input object, one statement, values, and an output that is one object or a list. The statement is one SELECT, or one INSERT, UPDATE, or DELETE that uses RETURNING. A call stays off until turned on.
- An app or another agent that grants a call runs it with `intx.callAgentDb` (or as a tool on a turn) and the call name. No model turn, no chat message. Asking in chat to expose the database for apps yields a database proposal; Confirm creates the table and saves those calls.
- When Artifacts is bound, every turn includes the private tool `agent_files` (list, read, write, search by path). The repository is created on the first file operation. Shared storage is one repository. Personal storage is one empty repository per person. The owner saves at most 16 named file calls (list, read, write one file, or search). Apps, workflows, and the agent checklist may use only enabled calls that are granted. Definitions stay in D1 when the binding is missing; a run then returns an error. MCP `agent_calls` does not list file calls.

### Connections

Gmail, Google Drive, Google Sheets, Google Docs, and an MCP server can ask for a connection. Settings chooses Shared (one grant; someone who can open Tools connects it from the Tools page, or someone with access connects from an app or agent; every call uses it) or Personal (one grant per person; the caller; schedule/API with no person uses the agent owner's grant). A grant records which person connected it; the connection API returns that as `connectedBy` when connected. Refresh tokens are encrypted with `SESSION_SECRET`.

- Gmail client id and secret start with `GMAIL_`. Connect requests `https://www.googleapis.com/auth/gmail.readonly`, and `https://www.googleapis.com/auth/gmail.compose` when Drafts is on. Sign-in stays on `openid`, `email`, and `profile`.
- Drive, Sheets, and Docs client id and secret start with `DRIVE_`, `SHEETS_`, and `DOCS_`. Account starts as Shared. Access starts as Full. Connect stores the refresh token. A shared Full account can also name an optional Worker refresh token until someone connects. Personal uses only that person's grant. Picker does not use that secret. Full Drive requests `https://www.googleapis.com/auth/drive`. Picker requests `https://www.googleapis.com/auth/drive.file`, and Sheets or Docs also request their own scope. Sheets Full requests `https://www.googleapis.com/auth/spreadsheets.readonly`, or `https://www.googleapis.com/auth/spreadsheets` when Write is on. Docs Full requests `https://www.googleapis.com/auth/documents.readonly`, or `https://www.googleapis.com/auth/documents` when Write is on. A grant whose scope is short of the current setting asks for a connection. Switching between Full and Picker, or turning Write on, asks for a connection again. Picker stores the scope Google returns and refuses a grant that still includes the full Drive scope. After Connect, Choose files opens Google Picker in the top-level page. Calls may use only those files, plus files the tool later creates in a chosen folder. A chosen folder is a place to create files. It does not open the files already in it. A spreadsheet or document must be chosen itself. Drive Write starts on for Full and can be turned off. Picker refuses Drive writes until Write is on. The callback is `/oauth/google/callback`. Sign-in stays on `openid`, `email`, and `profile`.
- An app with the tool checked calls `intx.connection`, `intx.connect`, and `intx.disconnect`. The parent starts sign-in. The frame does not receive the address or the token. A public page cannot connect.
- Agent chat shows a connect button when a tool result asks for a connection, and Choose files when a Picker result asks for files. The model may reply with a connect widget for a tool that agent already has. Connecting a personal account from that app or agent does not need the Tools section. Choose files runs in the top-level page. An app frame does not open Picker.

### Tools

A tool is instantiable or private. **New tool** offers fourteen instantiable kinds: code, API request, PG, MCP server, Browser, Artifacts, Dropbox, Google Drive, Google Sheets, Google Docs, Gmail, Trello, HubSpot, INTx Bridge. Each save creates an instance with a generated id (unique, hidden, not edited). The model calls that id. An Artifacts instance is one Git repository.

- An MCP server is one tool; the model calls the tools that server lists (generated ids, hidden; the list shows the name; at most 40). Test calls one. With MCP on, an external client sees those tools. The template's own id is not offered. The MCP URL stays fixed.
- INTx Agents is a private channel: not listed in Tools, not a checkbox on an agent or app, not exposed to MCP. `agent_files` is the same kind of channel when Artifacts is bound. Private channels have no Tools-page entry and no Triggers tab.
- Before a call, INTx checks that this agent may use that tool. A failed check stops the call. An external API, and Google for a Google resource, keep their own access rules. A run does not consult the group's tool list yet.

**INTx Bridge** picks one surface: Current User, Agents, Apps, Tools, Agent Activity, App Activity, Tool Activity, App Source, or Send Email.

- Current User: signed-in id, email, name, admin flag, createdAt, lastLoginAt, lastAccessAt, groups, open sections, sections they may edit, open settings pages, and settings pages they may edit.
- Agents: agents that person can open. Apps: those apps with folder, starred, public, and input model. Tools: enabled instantiable tools on the deployment.
- Agent / App / Tool Activity: the same usage history Activities shows, scoped to agents and apps that person owns, and to enabled tools. Agent Activity includes model, tokens, and cost when recorded. App Source: one app's component source plus provider, model, input model, and checked tools and agents. Those four need the Activities section.
- Send Email: one message from `EMAIL_FROM` through the `EMAIL` binding. Workers Free: verified destination only. Workers Paid: any address (3,000/month included, then $0.35 per 1,000). Verified destinations stay free on either plan. Person comes from the call (app session, agent launcher, Test, or MCP grant), never from arguments. Send Email does not need a person.
- On an agent schedule or API turn, person-scoped bridges use the agent owner; Activities still lists those runs as Schedule or API with no launcher person. A tool's own Schedule or API trigger has no person; person-scoped surfaces then return an error. Tools still reads the deployment.

**Editor, Test, Settings.** Selecting a tool shows its payload. A code tool has no service: source is an editor, Save writes it, Test runs the saved source. Any other tool calls its service, then follow-up code in the same kind of Worker. `data` is the service response; the default follow-up returns `data`. Build revises that source; Save writes it. An MCP follow-up runs on each of that server's results.

- Sidebars — code: Build, Test, Triggers, Settings. API, PG, Browser, Artifacts, Dropbox, Drive, Sheets, Docs, Gmail, Trello, HubSpot, Bridge: Build, Test, Presets (while Editing is on), Triggers, Settings. MCP: Build, Test, Triggers, Settings (no Presets).
- Test stays at the top, including when Editing is closed for Tools. Each input starts as one line and grows. Code Test shows the source result; others show the follow-up.
- Settings: name, description, preferred or folder, Worker secrets, enable, delete.

**Presets.** At most 16 per preset-capable instance. Name matches `^[a-z][a-z0-9_]{0,39}$`. Callable key `${toolKey}_${presetName}`. A locked `fixedPayload` JSON object (`{{field}}` placeholders: an exact `"{{field}}"` keeps type; an embedded placeholder interpolates text), optional `inputSchema` for caller fields only (string, number, boolean), a short description, and an enabled flag. Runtime: validate caller input against `inputSchema`, locked keys cannot be overridden, resolved payload is validated against the instance parameters and logged under the base instance. Agents and apps grant Full tool and/or individual enabled presets; preset-only Gmail grants still allow personal OAuth connections; workflows can pick enabled presets as steps; Tools Test can target Full tool or any saved preset; MCP `agent_save` accepts `{ key, full?, presets? }` alongside legacy bare tool key strings; Schedule, API, and external MCP triggers remain full-tool only.

**Triggers.** The tool starts on. Schedule, API, webhook, and MCP stay off until turned on. On an agent, a tool, and a workflow, each of those four is its own tab.

- Schedule: five-field cron in UTC and an optional JSON arguments object. A select fills every hour, every day at 3:00, every day at 8:00, weekdays at 8:00, every Monday at 8:00, or the first day of the month at 3:00. The field stays editable. Same select on an agent schedule. An MCP server names the remote tool in that object.
- API: `POST /api/tools/<id>/run` with `Authorization: Bearer <token>` and that arguments object. Optional `X-Intx-Caller` (at most 64 characters) names the caller in Activities when no person ran the call. An MCP server accepts `{"name":"<tool>","arguments":{}}`. Response is the JSON Test shows. The token is shown once (create or rotate) and stored as a hash.
- Webhook: POST when a schedule, API, agent, app, or MCP call finishes. Body: `toolKey`, `trigger`, `input`, `output`, `status`, `error`.
- MCP: external client can call the tool when the switch is on and the tool is enabled.

**Cache.** Off until Settings turns it on for that crafted tool or instance. Time to live is 60 seconds to 7 days; the default is 1 hour. Responses are stored in the `TOOL_CACHE` KV namespace. The key is the tool id, the person id, a digest of the input, and a generation counter. When the call is one tool on an MCP server, that digest also includes that tool's id. A second call with the same person and input returns the stored response and does not run the tool, spend, or send the webhook. Activities still records the call and marks it as cache. A tool Schedule or API trigger has no person and is not cached. A workflow step is cached for the owner or the person who started the job. Clear cache in Settings bumps the generation, and so does saving code, follow-up, settings, secrets, or presets. Connecting or disconnecting an account bumps it too. A failed call, a connect request, and a response larger than the KV value limit (25 MiB) are not stored. Activities still clips what it saves separately. When `TOOL_CACHE` is not bound, caching stays off.

**Secrets and connectors.** `run` reads named values from `env`. They stay out of D1, Settings, the client, and the model. Add each name to `secrets.required`. Prefixes: `TOOL_`, `HTTP_`, `POSTGRES_`, `MCP_`, `DROPBOX_`, `DRIVE_`, `SHEETS_`, `DOCS_`, `GMAIL_`, `TRELLO_`, `HUBSPOT_`. A Browser tool uses the `BROWSER` binding and has no secret. A call returns markdown, content, a scrape, links, a screenshot, a PDF, a snapshot, JSON, or an accessibility tree. An Artifacts tool uses the `ARTIFACTS` binding and has no secret. Each instance is one repository. Sharing is Shared (one repository) or Personal (one per person). The model lists, reads, and writes files, and can fork or merge branches. Git tokens are minted per write and are not stored. A tool Schedule or API call has no person, so Personal returns an error. An agent schedule or API call uses the agent owner.

- Code and API tools can name a list of secrets. A PG tool names one connection. Dropbox: app key, app secret, refresh token. Drive, Sheets, Docs: client id and client secret. Connect stores the refresh token. A shared account can name an optional refresh token until someone connects. Sheets Write and Docs Write start off. Trello: API key and token. HubSpot: access token and client token.
- MCP server: https URL; optional bearer secret; or OAuth via Connect (refresh token encrypted with `SESSION_SECRET`). A call sends the access token and refreshes it. A named bearer secret replaces that sign-in.
- API tool: method, URL, literal headers, body. `{name}` in path, query, or body is a required argument. `{name?}` in the query is optional; omit the argument to drop that query parameter. The host stays fixed.

**Code tools.** Build is a chat. The app/tools model returns a name, a description, parameters, and `run(args, secrets)`. A turn that changes the tool saves that definition. Saving from the editor writes the source on its own. `LOADER` runs that source in a new Worker: arguments and secret values in, JSON out; no other `env`, no D1, no session; `fetch` for http(s) only. Each call is a new Worker. Deleting a code tool removes it. `worker_loaders` needs Workers Paid. When `LOADER` is missing, Tools hides New Code and the transform panel, and the API refuses those writes.

**Agent checklists.** Until the owner saves which enabled tools the agent may call, none are injected. Agents lists other agents this person can open; each name folds open to Plain language (a model turn), each enabled database call (no turn), and each enabled file call (no turn). The owner checks each channel separately. Until that Agents choice is saved, no other agent is injected.

### Workflows

A workflow is its own section: a linear list of steps over enabled tools, enabled database calls on agents this person owns, enabled file calls on agents this person owns, sleep steps, and for-each blocks. Not a model turn and not a tool plugin. It may only name enabled tools, enabled database calls and file calls on agents this person owns, and enabled workflows this person owns. A file step sets `callKind` to `files`. Omitted `callKind` means a database call. Definitions stay with the owner. Conditional branches, approval waits, and parallel for-each stay out of this version. A new group does not include Workflows.

- Steps map arguments with `{{input.path}}` and `{{steps.stepId.path}}`. A string that is only a reference keeps the value's type. An empty output mapping returns the last step, or the input when there are no steps.
- Sleep: `sleepMs` resolves to an integer ms from 0 to 86,400,000; returns `{ sleptMs }`. Test caps sleep at 30 seconds. The job uses a durable workflow sleep.
- For-each: items expression → array (at most 200); nested leaf steps (at most 8) run once per item, in order, one item at a time. Leaves may use `{{item}}`, `{{item.path}}`, `{{index}}`, and may sleep. For-each cannot nest. Output: `{ items: [{ index, item, steps }] }`.
- A workflow step starts another enabled workflow this person owns and waits inside the step (30 minutes; a retry starts a new job). Output: `jobId`, `status`, `output`, `error`. A workflow cannot call itself, including through another workflow. A call chain is at most 3 workflows.
- Job binding: `WORKFLOW_JOB` (`JobWorkflow`). Each tool, database call, file call, workflow call, or sleep is its own workflow step (including each for-each iteration), so a failed step keeps earlier results. Sleep uses the platform sleep between begin and finish records. Permanent tool and database failures are recorded and not retried. Transient errors retry up to the step's retry count. A database step runs `runAgentDbContract` with no chat message: the launcher person, else the workflow owner (schedule and API). A file step runs `runAgentFileContract` the same way.
- Test, Schedule, API, Webhook, and MCP start a job. `POST /api/workflows/<id>/run` returns 202 with the job id. The bearer token can read that job. An agent or app that checks the workflow waits up to 20 seconds, then returns the job id. `intx.callWorkflow(id, input)` is the app call.
- Editing on Workflows creates and changes them on the step list. Steps fold open for name, tool, database call, file call, workflow, sleep duration, or for-each items, plus arguments and retries where they apply. Testing a step runs that saved step. The test input is saved on the workflow. Running shows each step's status and output. The sidebar opens on Triggers, and Settings stays beside it. MCP `workflow_save` uses the same step rules.
- D1: `workflows`, `workflow_messages`, `workflow_triggers`, `workflow_jobs`, `agent_workflows`, `app_workflows`.

### Groups and access

The owner can open the agent, and so can a member of a group that includes it. The chat follows that access. It has no share list of its own. Groups are records in INTx. Google Workspace is not read, and no directory scope is requested.

- A group grants agents, records tools, and grants widgets. Text cannot be turned off. It records which of Agents, Workflows, Tools, Models, and Activities members can open, and Editing for each. The group page does not list Apps. Activities has no Editing. Settings is open to every signed-in person. Profile is always there. A group also records which other settings pages (Users, Groups, Agents, Cost) may open or edit. Promote stays admin-only.
- Union of groups for open and edit. A person in no group opens no main section except Settings (Profile only). A new group includes Agents, with Editing on. An existing group keeps its sections and keeps Editing on for the sections it already opens. Saving a group leaves Apps closed.
- An admin in `ADMIN_EMAILS` can open and edit every section and every settings page. A direct request for a closed section or settings page is refused. While Editing is closed, New stays hidden and a direct edit is refused. On an agent, editing still stays with the owner. Membership is one or more groups per person.
- App Builder exposed in MCP starts off. When on, that group's people see the App Builder catalog on the external MCP server. An admin always has those tools. Each call still follows that person's sections and Editing, or every section when they are a super admin. A closed section returns an error.

### Agent owner UI and chat

Owner sidebar: Settings, Connections, Triggers, and Storage. Settings has General (name, preferred or folder, archived, sharing, export, delete), Chat (instructions and model), and Interface (Preview, Source, and History for the page). Connections has Tools, Workflows, and Agents. Tools with presets sit above the others. Triggers has Schedule, API, Webhook, and MCP. Storage has Database, and Files when Artifacts is bound.

- Schedule: five-field cron in UTC and optional input. Test starts a run the same way. Empty input is sent as "Scheduled run." Input and reply are added to the chat.
- New agent creates the agent immediately, named Agent 1, Agent 2, and so on, with the saved default prompt and model. Name and instructions are edited in Settings. Dictate appends speech on that instructions field. `POST /api/agents` still accepts an optional name and instructions.
- A group member opens the chat. While a chat or schedule is running, reasoning and tool calls received so far are shown; the finished reply replaces them.
- An assistant chat reply is one widget object. Text: `{"type":"text","content":"..."}` (`content` is markdown).
- `@` lists apps that person can open. `@name` tells the turn that app's id, name, and input model. Showing the page: `{"type":"app","content":"<id>"}` plus optional `input`. Chat renders the app in a sandboxed frame as `intx.input`. Opening the frame still requires that this person can open that app. Schedule, API, function, and MCP calls do not name an app.
- Widget prompt lists text, selection, and select. Another widget is added when this person may use it. Tasks is a checklist; a check sends the new markdown as the next message. App is added when a message names an app and this person may use that widget. A person in no group may use every widget. A person in a group may use Text plus widgets any of their groups allow. An existing group includes App; a new group does not include App or Tasks until they are checked.
- App, tool, follow-up, and workflow chats use the same selection and select shapes, and keep their own reply format. Schedule and function use Text only. API, and an app call of an agent with API on, use the free JSON Schema on that API trigger. App call with API off, and MCP, return plain text.
- Hover a reply to copy it or see when it was sent. Selecting text in a text reply opens a prompt; Enter sends that prompt with the selection in quotes. Anyone who can open the agent can fork that reply into a new agent they own (instructions, model, tool choice, messages through that reply). Triggers and database calls stay on the original.
- Clear removes the messages and leaves the agent (owner; on a personal agent, each person can clear their own chat). Edit a sent message: that message and every message after it are removed, then the edited text is sent. Clear and edit wait until the agent is not running. Send becomes Stop while a message is sending or a turn is running. Stop ends the turn; the message stays; the reply is not saved.
- Paste images (PNG, JPEG, GIF, WebP, up to 8 MB each) as previews above the draft; sending leaves those previews. Chat text stays within 4000 characters. Overflow paste becomes a document chip (title = first line). Attach picks a text file the same way (title = file name). PDF, image, HTML, or Office is converted with Workers AI `toMarkdown` (`POST /api/extract`). When documents are off, Attach still previews an image. Send may include only chips. At most five documents per message, each at most 200,000 characters. The stored message keeps the short note; the document lives on the object; the thread shows the chip. The turn names those documents; the model reads a slice with `document_read`. Clear, an edit that drops that message, and deleting the agent remove those documents. A fork copies documents for the messages it keeps.

### Build chats

Build is a chat for a code tool and for follow-up code. Those chats use the app/tools model, keep every message, treat an edit as truncate-and-resend, and treat Stop as end-the-turn (message stays, reply not saved). A reply that changes the saved definition writes it. An app page is written in Source or saved over MCP. A workflow is edited on its step list or saved over MCP.

### Activities and cost

Activities lists agent runs, app opens, tool calls, and workflow jobs. Tabs: Agents, Apps, Tools, Workflows, Cost. It does not change a run. A person in no group does not open it. A new group does not include it; an existing group does not until it is checked.

- Cost: USD and token totals for a time range, filterable by group, user, tool, model, agent, app, and workflow. Admins see a banner when an organization cap has warned or reached its limit this month.
- An app open is recorded on page load, including a public page, with no code inside the app. Build can call `intx.activity(name)` for a named activity in that same list.
- A tool call records who ran it, how it started, whether it finished, input, output, start, finish, and duration. A cache hit is recorded the same way and marked cache; it has no cost. Selecting a tool lists its calls; selecting a call shows that detail in the sidebar. An API call with no person can send `X-Intx-Caller` so Activities shows that label instead of Anonymous.
- A workflow job records each step (tool, status, start, finish, error, input, output). Owner sees their jobs; an admin sees every owner's jobs.
- The list is agents that have a run. An admin in `ADMIN_EMAILS` can open every owner's runs; Owner and launcher narrow that list. Anyone else sees only agents they own (Owner select hidden; API refuses another owner's runs). Launcher is the person who started a chat, app call, or MCP call, the agent that made a function call, or Schedule or API when no person started it.
- Selecting an agent lists its runs and the agent summary. Selecting a run shows status, trigger, timing, tools, model-call count while tools were available, model, tokens, cost, input, and output or error. Selecting it again clears it. Turns show reasoning, model text or final reply, tokens and cost when recorded, and each tool call's input and output. Output renders as the widget, with Raw for JSON. A run that did not save tools or turns says they were not recorded.
- Pricing: input USD / 1M tokens, output USD / 1M tokens, and tokens-per-call added to input. Each priced model completion or tool call appends one `cost_events` row.
- Group optional monthly USD limit per member for agents, apps, and workflows; several groups → the lowest set limit; covers every item in that category including ones they create. Settings → Cost: organization monthly caps on a model, a tool, or the whole deployment (block or notify, optional warn percent). Not edited on the model or tool page. A blocking cap refuses the call when the month total would meet it, and when the call cannot be priced.
- Build (tool, follow-up) is ledgered as build and checked only against the model cap. Tool Test, Schedule, and API are checked only against the tool cap. A public app is spent by the app owner. Schedule and API with no person are spent by the owner. Nested workflow steps count as workflow spend.

### Settings, models, and admins

Settings → Users is the allowlist. An admin adds a name, a Google email, and one or more groups. No mail is sent. Any other Google account is refused after Google verifies it. An `ADMIN_EMAILS` address not yet on the list is added on first sign-in. A super admin (`ADMIN_EMAILS`) changes only their own user entry (for example groups). No one removes a super admin from the list. Remove on anyone else confirms, then deletes that account, sessions, memberships, and the agents, apps, and workflows it owns (chats and private databases). A personal chat on someone else's agent is deleted too. Messages in a shared chat stay. Tools and activity history stay. That email cannot sign in again until it is added, and that add creates a new account.

- Admins are Google accounts in `ADMIN_EMAILS` (signed-in email). An admin can open Apps, Agents, Tools, Workflows, Models, Activities, and Settings. Settings lists Profile first, then Users, Groups (closed until opened), Agents, Cost, and Promote. It edits the prompt a new agent starts with, the builder model, the model a new agent starts with, groups, and the allowlist when a group grants that page. Models edits the provider lists and token prices. New adds an OpenAI-compatible provider: a name, an https base URL, and a Worker secret whose name starts with `LLM_`. The secret value stays on the Worker. Export downloads that provider and the models saved on it, including prices, and not the secret value. Import of that file creates a new provider and saves those models. A built-in provider export replaces that provider's model list. A conflicting name gets a copy suffix. Built-in providers are not deleted. A provider is offered when its secret is set and it lists at least one model. Promotion does not copy these providers. Accent, live dictation, company name, and company logo stay in Wrangler vars. A group can open Tools, Models, or Activities, and individual settings pages, for someone who is not an admin.
- D1 holds people, groups, memberships, group settings pages, group app and widget grants, app and agent database-call grants, apps, app versions, crafted tools and their messages, tool instances, sidebar order, workflows and their messages, triggers, and jobs, agent and app workflow grants, MCP clients, authorization codes, MCP grants, MCP server sign-ins, and custom model providers. The Agent object holds the schedule and the current run.
- Chat uses the model saved on the agent. Models lists the models each ready provider offers. Settings → Agents saves the prompt a new agent starts with, the builder model, and the model a new agent starts with. Until a prompt is saved: "You are a helpful assistant. Answer clearly and concisely." Until a model is saved there: the builder model, then the first Cloudflare model. An empty Cloudflare list uses `AI_MODEL`.
- Cloudflare Workers AI needs no API key. OpenAI, Anthropic, Google, OpenRouter, DeepSeek, Moonshot, and xAI need `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`, `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, `MOONSHOT_API_KEY`, and `XAI_API_KEY`, and at least one listed model. A provider added in Models needs its `LLM_` secret and at least one listed model. Those keys stay out of D1, Settings, the client, and the model.

### Agent interface

An agent is created as a chat. It may have one interface: a compiled React page, an input model, versions, a public id, and Editing locked. A second page is a second agent. There is no Apps section. A group grant of the agent covers the interface. Opening the agent shows the interface when one is saved. Chat stays a switch for anyone who can open the agent. Schedule, API, MCP, and function turns still run the agent and do not render the page.

The page is written in Source on that agent, or over MCP with `agent_interface_read` and `agent_interface_save`. The Worker compiles it. `app_read` and `app_save` still compile an existing page. There is no `app_bind` and no `app_data`. Database calls and tables stay on the agent (`agent_calls` and the agent's schema). Tool, agent, and workflow checks stay the agent checklist.

- Enabled database calls and file calls on this agent are available in the page with no second grant. `intx.callAgentDb` and `intx.callAgentFiles` take this agent's id. Tools, other agents, and workflows are the ones checked on this agent. A checked other agent's database and file calls are the ones checked on this agent.
- Input model stays empty until set. Up to 16 fields: name, type (text, number, or yes or no), description. The page reads `intx.input`. `intx.setInput(values)` asks the parent to keep matching field names; the frame cannot change the parent URL.
- Opening the page is recorded. The page can call `intx.activity(name)`.
- Source save and MCP save each commit a version. Settings → Interface switches Preview, Source, and History. Saving the source removes later versions.
- Sandboxed frame: no parent origin. The same frame can appear in agent chat. `@` names an agent that has an interface, and the reply can show that interface. Runtime is a separate asset of React, Mantine, Mantine dates, and ECharts, not the page bundle. No network from the frame. External https links open with `intx.openExternal(url)` from a click handler; the parent opens a new tab.
- Editing locked starts off. When on, Source cannot be saved, History cannot restore, and `app_save` and `agent_interface_save` refuse the write.
- Public starts off. On: a `/pub/` page with an id that is not the agent id; anyone with the link, no sign-in, no input. A public visit cannot call a database call or a file call. Off removes the id. On again creates a new id.
- The frame does not receive the session, a token, or a tool secret. A call does not add a message to the agent's chat. The page keeps state with this agent's database calls.

### MCP

External clients connect to `/mcp`. INTx is the OAuth 2.1 authorization server. The person approves with the existing Google session. The grant stores that user id. No new Google scope; no second user directory.

- A tool is callable when it is enabled and its MCP trigger is on. INTx Agents is never exposed. An agent is callable when its MCP trigger is on and this person can open it. Both switches start off. The call checks that account again. A group's recorded tools are still not consulted.
- Client lists a tool or agent under a lowercase name taken from the written name (title stays; id stays on the call).
- App Builder (group switch on, or admin) lists the full builder catalog. A closed section does not hide a tool. The call uses the signed-in person. An address in `ADMIN_EMAILS` can open and edit every section and every settings page. Anyone else gets the union of their groups. A refused call returns "This section is not open to you.", "Editing is not open for this section.", or "This settings page is not open to you."
  - Agents: `agents_guide`, `agents_list`, `agent_read`, `agent_save`, `agent_calls`, `agent_agents`, `agent_workflows`, `agent_triggers`, `agent_files`, `agent_schema`, `agent_interface_read`, `agent_interface_save`. List and read need the Agents section. Create, edit, calls, checklists, triggers, file calls, schema, and the interface need Editing on Agents. Writes stay with the owner. `agent_read` includes triggers, file calls, both checklists, and connection status. Connecting stays in the browser. `agent_schema` is one CREATE, ALTER, or DROP for a table or index. Public id, Editing locked, and version history stay on the agent page.
  - Apps still listed for an existing page: `apps_guide`, `apps_list`, `app_read`, `app_save`. Prefer the agent interface tools. There is no `app_bind` and no `app_data`.
  - Workflows: `workflows_guide`, `workflows_list`, `workflow_read`, `workflow_save`, `workflow_triggers`. List and read need the Workflows section. Create, edit, and triggers need Editing on Workflows. Save uses the same step rules as the page. Writes stay with the owner.
  - Tools: `tools_guide`, `tools_list`, `tool_read`, `tool_save`, `tool_presets`, `tool_triggers`. List and read need Tools. Create, edit, presets, triggers, and delete need Editing on Tools. Secrets are names. A missing name comes back with a Wrangler instruction. The value is never returned. OAuth, Picker, Test, cache, and placement stay on the Tools page.
  - Read only: `models_list` needs Models. `activities_list` needs Activities and takes one tab. `users_list`, `groups_list`, and `cost_read` need that settings page.
- App, workflow, agent, tool, and platform builder names stay reserved on the catalog. `@modelcontextprotocol/server` speaks streamable HTTP. `zod` describes each tool's arguments.

### Sidebars and home

Agents, Apps, Tools, and Workflows list by created time, oldest first. An archived agent, app, or workflow stays out of that section sidebar until the person turns on Show archived. The owner marks an item archived in Settings. Archiving an agent or a workflow that has triggers on asks for confirmation, then turns Schedule, API, Webhook, and MCP off. On Apps, Agents, and Tools, Arrange pins items and folders into `sidebar_order` for that person. Pinned rows stay at the top; a pinned folder moves as one row. Tool type groups are not pinned. Unpinned rows keep the automatic order. A name filter turns Arrange off.

- Preferred items sit between the filter and the rest of the list, outside every folder, with a star. Settings on an agent, an app, or a tool can mark it preferred or put it in a named folder (existing or new). Preferred and folder are alternatives: starring clears the folder, and a folder clears the star. Named folders come next, then remaining items.
- Remaining tools group by type when that type has at least one: Code, APIs, Postgres, MCPs, Browser, Artifacts, Dropbox, Trello, HubSpot, Google Drive, Google Sheets, Google Docs, Gmail, Bridges. An agent shows an icon for each trigger that is on: Schedule, API, Webhook, MCP.
- Small screen: header keeps company name or logo and Sign out as an icon; account name and section list are in the sidebar. Home keeps the welcome picture and name, and one widget per open section. Someone in no group sees the welcome only.

### Import and export

The owner of an app, an agent, or a workflow can export one JSON file (that item plus the agents and workflows it uses). A person with Editing on Tools can export one tool the same way from Settings. A person with Editing on Models can export one provider and the models saved on it. Import creates new items owned by the importer, or a new tool from a tool export. A custom provider export creates a new provider and its models. A built-in provider export replaces that provider's model list. API keys stay out of the file. Chat, triggers, tokens, tool secret values, table rows, and repository bytes stay out. Custom tables are created empty from their CREATE statements; database calls and file calls are saved. The target creates an empty repository on first use. On agent, app, and workflow exports a tool is named by its plugin and its name; Import uses it only when exactly one enabled tool on this deployment matches. A miss or two matches is a warning, and that grant or workflow step is left off. A tool export carries definition, settings, presets, follow-up, and secret names so Import can duplicate it; a conflicting name gets a copy suffix. A model not offered here becomes the default for a new agent or app. Editing must be on for each section in the file. Import does not change groups.

Promotion is a separate file for moving a deployment's configuration onto another one. An admin downloads it from Settings. Apply upserts agents, apps, workflows, and tools by id and does not delete items that are only on the target. Owner is remapped by email onto a user who already exists. Chat, rows, groups, OAuth tokens, API tokens, and Worker secret values are not in the file. Missing custom tables are created empty on that agent's object. An existing table with a different CREATE is left alone. Do not delete the agent object to replace it.

### Later paths

A Google account per agent, a platform service account, and domain-wide delegation stay optional later paths.

## Layout

```
src/client/      React UI
  agents/        Agent list, chat, and settings
  activities/    Agent runs, app opens, tool calls, and workflow jobs
  apps/          App pages
  tools/         Tool list, definition, and settings
  workflows/     Workflow list, steps, and jobs
  settings/      Admin settings
  models/        Provider list, models, and prices
  shell/         App shell
  theme/         Accent and Mantine theme
  chat/          Chat panel and mentions
src/app-runtime/ React, Mantine, and ECharts for an app frame
src/extension/   Chrome side panel that runs the client
src/macos/       Native Mac menu-bar companion
src/worker/      Hono API, Google OAuth, PlatformAgent, TurnWorkflow
  auth/          Sign-in, session, companion handoff, admins
  access/        Groups, users, sections
  agents/        Agent object, turns, fork, private store
  chat/          Messages, prompt, steps
  llm/           Model calls and providers
  tools/         Tool instances, code tools, and triggers
  mcp/           MCP server
  apps/          App pages
  activities/    Agent runs
  workflows/     Workflow jobs
  import/        Export and import of apps, agents, and workflows
  promote/       Promotion of configuration between deployments
  triggers/      Schedule, API, and MCP triggers
  settings/      System settings
src/tools/       Tool plugins, one folder each
src/widgets/     Chat reply widgets and the app selection and select widgets, one folder each
migrations/      D1 SQL
```

`wrangler.jsonc` and `.dev.vars` are local and gitignored. The tracked templates are `wrangler.jsonc.example` and `.dev.vars.example`.

## Commands

```bash
npm run dev                 # http://localhost:5173
npm run build
npm run build:extension     # Chrome side panel in dist/extension
npm run build:macos         # menu-bar app in dist/macos/INTx.app
npm run deploy              # build + wrangler deploy
npm run cf-typegen          # regenerate binding types from wrangler.jsonc.example
npm run db:migrate:local
npm run db:migrate:remote
npm test
```

Optional extra Wrangler installs (not in `package.json`): copy `scripts/cloudflare-env.example.mjs` to `scripts/cloudflare-env.local.mjs`, define installs there, then e.g. `node scripts/cloudflare-env.local.mjs dev <name>`.

## Stack

- TypeScript, ESM, Node.js 22 or newer
- React UI with Mantine (`@mantine/core`)
- One Worker for the API and the UI static assets
- Agents SDK (`agents`), D1, Workers AI
- Google OAuth (authorization code) for sign-in
- A dependency only when a change needs it, with the reason stated in the change

Prefer current Cloudflare and Google docs over memory for APIs, scopes, bindings, limits, and configuration. A new Worker uses a current compatibility date and turns on logs and traces.
