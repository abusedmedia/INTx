# INTx

Open-source platform for agents. Cloudflare runs it. Google signs people in. Each deployment uses its own Cloudflare account and Google OAuth client.

A person signs in with Google when **Settings → Users** already lists their email. Groups decide which sections, agents, and widgets they can use. An agent is chat plus tools, workflows, other agents, triggers, and a private SQLite database. When the `ARTIFACTS` binding is present, the agent also has a private file repository. Sharing is Shared (one chat, one database, and one file repository) or Personal (one of each per person; a personal file repository starts empty). The owner keeps settings; members open the chat.

Agents, apps, and workflows can be **archived** in Settings to hide them from that section’s sidebar until someone turns on **Show archived**. Archiving an agent or workflow that has triggers on asks for confirmation and turns Schedule, API, Webhook, and MCP off.

## What you get

| Area | What it does |
| --- | --- |
| **Agents** | Chat with instructions, model choice, live reasoning and tool steps, widgets (text, selection, select, tasks, app), `@` mentions for agents with an interface, paste/attach documents, dictation, fork, clear, edit. Owner sidebar: Settings (General, Chat, Interface), Connections (Tools, Workflows, Agents), Triggers (Schedule, API, Webhook, MCP), and Storage (Database, and Files when Artifacts is bound). |
| **Agent interface** | Optional React page on an agent (sandboxed frame: React, Mantine, ECharts). Opening the agent shows it; Chat stays a switch. Settings → Interface switches Preview, Source, and History. Public `/pub/` links and Editing locked stay. The page uses that agent's database calls and file calls, and the tools, other agents, and workflows checked on it. Written in Source or with MCP `agent_interface_save`. `@` names an agent, and a reply can show its interface. A public visit cannot call a database call or a file call. |
| **Tools** | Fourteen instantiable kinds: Code, API, Postgres, MCP, Browser, Artifacts, Dropbox, Google Drive / Sheets / Docs, Gmail, Trello, HubSpot, INTx Bridge. Build + Test + Presets (on non-Code, non-MCP instances) + Triggers (Schedule, API, Webhook, and MCP, each on its own tab) + Settings. Secrets stay on the Worker. Gmail, Drive, Sheets, Docs, and MCP can be a shared account or a personal connection. Browser uses the `BROWSER` binding. Artifacts uses the `ARTIFACTS` binding: each instance is one Git repository. |
| **Models** | Provider model lists, token prices, and an importable suggestion catalog (`catalog/llm-model-catalog.json`). Workers AI always includes the `AI_MODEL` default. API keys stay Worker secrets. |
| **Workflows** | Deterministic steps over tools, agent database calls, agent file calls, nested workflows, sleep, and for-each. No model turn. Test runs a job. Triggers are Schedule, API, Webhook, and MCP, each on its own tab. The step list edits the definition. MCP can save it too. |
| **Activities** | Agent runs, app opens, tool calls, workflow jobs, and a Cost view (USD and tokens by model, tool, agent, app, workflow, group, and user). |
| **MCP** | External clients (Claude, ChatGPT, Cursor) at `/mcp` with OAuth 2.1 over the Google session. Call enabled tools and agents with MCP on. Optional App Builder tools list and edit agents, workflows, and tools, and read models, activities, users, groups, and cost. A call follows that person's groups, or every section when they are a super admin, and returns an error when the section is closed. |
| **Clients** | Web UI, Chrome side panel (`npm run build:extension`), Mac menu-bar companion (`npm run build:macos`). |

Chat, schedule, API, function, app, and MCP calls start the **same turn** on one Durable Object per person and agent. Database calls and file calls do not start a turn. Runs live in D1; chat and private tables live on the object. File bytes live in the agent's Artifacts repository.

## Import and export

The owner of an app, agent, or workflow can download one JSON file from Settings. The file includes that item and the agents and workflows it uses. With Editing on Tools, a tool can be exported from its Settings the same way. With Editing on Models, a provider can be exported with the models saved on it, or a model catalog file (`intx.model-catalog`) can be imported for Models suggestions. Import creates new copies for the signed-in person, or a new tool from a tool export. A custom provider export creates a new provider and its models. A built-in provider export replaces that provider's model list. API keys stay out of the file. It does not copy chat, triggers, tokens, rows, or file bytes. Custom tables are created empty, with the same database calls. File calls are saved; the repository is created empty on first use. On app, agent, and workflow files, import attaches a tool only when this deployment has one enabled tool with the same kind and name. A tool file carries definition, settings, presets, follow-up, and secret names so import can duplicate it. Anything it cannot match is listed before you confirm, and left off. A model this deployment does not offer falls back to the default. Editing on each section in the file is required. Import does not add group grants.

An admin can download a promotion file from Settings → Promote and apply it on another deployment. Agents, apps, workflows, and tools keep their ids, so a later apply replaces the same item and creates one that is missing. Items that exist only on the target stay. The owner's email must already be on that deployment's user list. Chat, table rows, group grants, OAuth tokens, API tokens, and Worker secret values stay on the instance where they were created. Secret fields in a tool are names, not values. Custom tables that are missing are created empty. A table that already exists with a different shape is left as it is.

## Tools at a glance

**New tool** creates an enabled instance with a generated id (hidden; the model calls that id).

- **Code** — `run(args, secrets)` in a Worker Loader isolate (`LOADER`; needs Workers Paid).
- **API** — method, URL, headers, and body. `{name}` in the path, query, or body is required; `{name?}` in the query is optional (omit the argument to leave that parameter out). The host stays fixed.
- **PG / MCP / Browser / Artifacts / Dropbox / Drive / Sheets / Docs / Gmail / Trello / HubSpot** — call the service, then optional follow-up code. Sheets and Docs Write start off. Gmail Drafts start off. Gmail, Drive, Sheets, Docs, and MCP Account is Personal or Shared. Drive, Sheets, and Docs start as Shared. Personal connects from the tool, from an app that has it checked (`intx.connection` / `intx.connect`), or from an agent chat. Shared is connected from the Tools page by someone who can open Tools, or from an app or agent by someone with access. A shared Drive, Sheets, or Docs account can keep using an optional Worker refresh token until someone connects. Access starts as Full. Picker limits the grant to files chosen in Google Picker and does not use that refresh token. Browser opens one URL with the `BROWSER` binding and returns markdown, HTML, a scrape, links, a screenshot, a PDF, a snapshot, JSON, or an accessibility tree. Artifacts is one Git repository per instance (`ARTIFACTS` binding). Sharing is Shared (one repository) or Personal (one per person). The model lists, reads, and writes files, and can fork or merge branches. Git tokens stay on the Worker.
- **INTx Bridge** — Current User, Agents, Apps, Tools, Agent Activity, App Activity, Tool Activity, App Source, or Send Email (`EMAIL_FROM` + Email Routing).

Template instances other than MCP can also define named **presets** (up to 16 per instance): a locked `fixedPayload` JSON object (with optional `{{field}}` placeholders) plus an optional `inputSchema` declaring only the fields the caller may supply. Agents and apps can grant Full tool access and/or individual enabled presets; workflows can call enabled presets directly; the Tools Test tab can test any saved preset.

Settings can cache a tool's response. It is off until turned on, with a time to live and Clear cache. Entries live in a KV namespace bound as `TOOL_CACHE`, one per person and input. A cache hit still appears in Activities as cache and does not run the tool again. A tool's Schedule and API triggers are not cached. Omit the binding and caching stays off.

**INTx Agents**, **document_read**, and **agent_files** (when Artifacts is bound) are private channels: not listed in Tools, not exposed to MCP. The owner saves named file calls on the agent. Apps call a granted one with `intx.callAgentFiles`. A workflow step sets `callKind` to `files`. A public page cannot call one.

Secret name prefixes: `TOOL_`, `HTTP_`, `POSTGRES_`, `MCP_`, `DROPBOX_`, `DRIVE_`, `SHEETS_`, `DOCS_`, `GMAIL_`, `TRELLO_`, `HUBSPOT_`. Add each name to `secrets.required` in `wrangler.jsonc`. Gmail, Drive, Sheets, and Docs store connected refresh tokens in D1, encrypted with `SESSION_SECRET`. A shared Full Drive, Sheets, or Docs account can also name an optional Worker refresh token until someone connects. Picker does not use that token. A Browser tool uses the `BROWSER` binding and has no secret. An Artifacts tool uses the `ARTIFACTS` binding and has no secret.

## Access

| Party | Job |
| --- | --- |
| Google | Sign-in (`openid`, `email`, `profile`). |
| INTx | Groups, allowlist, agents, apps, tools, workflows. |
| Cloudflare | Worker, Durable Objects, D1, Workflows, Workers AI. |

Groups record section access (Agents, Workflows, Tools, Models, Activities) and Editing per section. The group page does not list Apps. It also records which **Settings** pages (Users, Groups, Agents, Cost) members may open or edit, agent and widget grants, and optional **App Builder exposed in MCP**. A new group gets Agents with Editing on. Saving a group leaves Apps closed. Activities has no Editing. **Settings** is open to every signed-in person; **Profile** is always the first page there. Text widgets are always on; App and Tasks are opt-in for new groups. Admins in `ADMIN_EMAILS` open and edit every section and every settings page. Someone in no group still opens Settings → Profile and the home welcome only.

A person who can open an app can run its checked tools, agent turns, and database calls without those items granted on the group. Group-recorded tools limit which enabled tools a member can pick on agents, apps, and workflows (union across their groups; admins see every enabled tool). Runs and app calls do not re-check that list.

## Security

Sign-in is Google OAuth (`openid`, `email`, `profile`). A Google account opens this deployment only when **Settings → Users** already lists that email. INTx keeps no passwords and no second user directory. A further Google scope is requested only when a connection needs it. Gmail Drafts start off, and Sheets and Docs Write start off. Drive Full requests the Drive scope, and its Write starts on. Drive, Sheets, and Docs can use Picker so the grant covers chosen files. Switching between Full and Picker, or turning Write on, asks for a connection again. Groups live in INTx. Sign-in stays on `openid`, `email`, and `profile` and does not request a directory scope.

Roles are groups. A group is the record of what its members can open and what they can edit: sections (Agents, Workflows, Tools, Models, Activities), Settings pages (Users, Groups, Agents, Cost), agents, and widgets. A person in several groups receives the union of those grants. Someone in no group opens Settings → Profile and the home welcome only. Addresses in `ADMIN_EMAILS` can open and edit every section and every settings page, and are the only people who can promote a deployment. Editing an agent stays with its owner. A direct request for a closed section, a closed settings page, or an edit while Editing is off is refused. On MCP, the same check runs again for that person; a closed section returns an error. App Builder on MCP stays off until a group turns it on.

Prevention on a deployment:

- **Secrets stay on the Worker.** OAuth client secrets, `SESSION_SECRET`, model keys, and tool secrets are not written to D1, Settings, the client, prompts, logs, or export files. Connected refresh tokens are stored encrypted with `SESSION_SECRET`. An API token is shown once and stored as a hash. Export, import, and promotion omit chat, table rows, OAuth tokens, API tokens, and secret values.
- **Triggers start off.** Schedule, API, Webhook, and MCP on an agent, a tool, or a workflow stay off until turned on. Archiving an agent or workflow that has triggers on turns those four off.
- **Private data stays on the agent.** Chat, custom tables, and the file repository follow that agent's sharing. A public `/pub/` page has no sign-in and cannot call a database call or a file call. The model cannot change or drop the chat table. Table and index names starting with `cf_`, `_cf_`, `sqlite_`, `__`, or `pragma` are refused.
- **The interface is sandboxed.** An agent page runs in a frame that does not receive the parent origin, the session, or a tool secret, and has no network of its own. External https links open from the parent.
- **Code tools run isolated.** Each call is a new Worker Loader isolate: arguments and the named secret values in, JSON out, `fetch` for http(s) only. The isolate does not receive D1, the session, or the rest of the Worker environment.
- **Connections follow the caller.** A Personal grant is that person's refresh token. Schedule and API with no person use the agent owner's grant. The frame never receives the token; the parent starts Connect.

## Settings and deployment config

**Settings** (D1): **Profile** (signed-in identity), Users (sign-in allowlist), Groups (section access, settings page grants, and monthly USD limits per member), Agents (default prompt, builder model, and the model a new agent starts on), and Cost (organization caps and alert addresses). Promote stays admin-only. **Models** holds the provider catalogs and token prices. It lists the built-in providers and any OpenAI-compatible provider added there. New asks for a name, an https base URL, and a Worker secret name starting with `LLM_`. The secret value stays on the Worker. Export downloads that provider and the models saved on it, with prices and without the secret value. Import creates a new provider from a custom export, or replaces the model list of a built-in provider. A name already in use gets a copy suffix. Built-in providers stay and cannot be deleted. A provider is offered when its secret is set and it has at least one model. Promotion does not copy providers added here. Prices and limits are described under [Cost](#cost).

**Worker vars** (not edited in Settings): `ACCENT_COLOR`, `LIVE_DICTATION` (`true` for Live Nova-3), `COMPANY_NAME`, `COMPANY_LOGO`, `EMAIL_FROM`, `AI_MODEL` (fallback when the Cloudflare model list is empty), `AGENT_TURN_CONCURRENCY` (empty or `0` means no cap).

**Worker secrets**: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, `ADMIN_EMAILS`, optional `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY`, `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, `MOONSHOT_API_KEY`, `XAI_API_KEY`, `LLM_` secrets for providers added in Models, plus tool-named secrets.

Until Settings → Agents saves a prompt, a new agent starts with a short helpful default. Until it saves a new-agent model, a new agent uses the builder model, then the first Cloudflare model. Cloudflare needs no key. Each other provider needs its secret and at least one listed model.

## Cost

A model and a tool share one price: USD per 1M input tokens, USD per 1M output tokens, and a whole number of tokens added to the input on every call. Both rates must be set before a call has a cost. On a tool, the tokens per call are the whole charge. On a model, they are added to the tokens the provider reports. Models stores a model's price. Each tool's Settings stores that tool's price. Settings → Cost is the only place that sets a ceiling.

Each priced call is one row on the ledger. Activities → Cost shows USD and token totals for any time range, and can narrow them by group, user, tool, model, agent, app, or workflow.

| Call | Whose month it uses |
| --- | --- |
| Agent, app, or workflow | That category, for the person who started it. A schedule or an API call with no person uses the owner. A public page uses the app owner. |
| A workflow step started from an agent or an app | Workflows, for that same person. |
| Build (tool or follow-up) | The model cap only. |
| Tool Test, Schedule, or API | The tool cap only. |

Limits use the UTC calendar month.

- A group can set an optional USD amount per member for Agents, for Apps, and for Workflows. Someone in more than one group gets the lowest amount that is set. The amount covers every item in that category, including ones they create. An empty field means that group sets no limit for the category. A person in no group has no category limit.
- Settings → Cost can set an optional USD amount for one model, one tool, or the whole deployment. Each amount can block further calls or only notify, and can warn at a percent of the amount.
- When a blocking limit applies, a call that cannot be priced does not run. A tool with both rates set and zero tokens per call is treated the same way. When no blocking limit applies, that call runs and stays off the ledger.
- The check runs before the call. The next call stops once this month's total plus that call's known charge would meet the limit.

A warn and a limit each send one email per month, to the addresses in Settings → Cost, or to `ADMIN_EMAILS` when that list is empty. Mail uses `EMAIL_FROM`. Admins also see the open alerts on Activities → Cost.

## How a turn runs

The agent stores the input and starts a Workflow. Chat and schedule read messages from the object; the turn can create and query private tables (reserved `cf_` / `sqlite_` / `__` / `pragma` names are refused). Output shape depends on the trigger: widget JSON for chat/schedule/function; API schema JSON when API is on; plain text for MCP and for app calls when API is off. Webhooks POST the result when configured. On a deployed Worker the turn finishes after the browser closes; locally it needs `npm run dev` still running.

`AGENT_TURN_CONCURRENCY` caps how many top-level turns run at once across the deployment: chat, schedule, API, MCP, and app. A nested function call does not take a slot. Past the cap, the turn is stored as queued and starts when an earlier turn finishes, in the order they were asked. The chat shows that it is waiting. API, MCP, and app calls keep the same run id and poll until it finishes. One store still runs one turn at a time. Tools and workflow jobs are not capped. Promotion does not copy this var. An empty value leaves turns uncapped.

## Stack

| Piece | Choice |
| --- | --- |
| Language | TypeScript, ESM, Node.js 22+ |
| UI | React, Mantine |
| App and API | One Cloudflare Worker + static assets |
| Agent / schedule | Agents SDK Durable Object + turn Workflow; private SQLite on the object; runs in D1 |
| Data | D1 for people, groups, apps, tools, workflows, MCP grants, activity, and the cost ledger |
| Models | Workers AI (no key); optional OpenAI, Anthropic, Google, OpenRouter, DeepSeek, Moonshot, and xAI; OpenAI-compatible hosts added in Models |
| Auth | Google OAuth; INTx groups for access |
| License | MIT |

## Deploy

Full steps: [INSTALL.md](INSTALL.md).

```bash
npm install
npx wrangler login
npx wrangler d1 create intx   # copy database_id into wrangler.jsonc
npm run db:migrate:local
npm run db:migrate:remote
# configure Google OAuth, then:
npm run deploy
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET
npx wrangler secret put ADMIN_EMAILS
# optional:
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put GOOGLE_API_KEY
npx wrangler secret put OPENROUTER_API_KEY
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler secret put MOONSHOT_API_KEY
npx wrangler secret put XAI_API_KEY
```

`npm install` copies `wrangler.jsonc.example` → `wrangler.jsonc` when missing. Local:

```bash
cp .dev.vars.example .dev.vars
openssl rand -base64 32   # SESSION_SECRET
npm run dev               # http://localhost:5173
```

Google redirect URIs: `http://localhost:5173/auth/callback` and `https://<worker>.<subdomain>.workers.dev/auth/callback`. Drive, Sheets, and Docs use their own OAuth clients, not the sign-in client. Connect uses `http://localhost:5173/oauth/google/callback` and `https://<worker>.<subdomain>.workers.dev/oauth/google/callback`. Gmail keeps `/oauth/gmail/callback`. Drive, Sheets, and Docs can use Picker instead of full account access. That needs the Google Picker API, a referrer-restricted browser API key, and the Cloud project number. See `src/tools/GOOGLE-OAUTH.md`.

## Chrome extension

```bash
npm run build:extension
```

Load `dist/extension` unpacked. Set the deployment URL in options. Sign-in opens a tab; the panel sends `x-intx-session` with API calls.

## Mac companion

Menu-bar app for macOS 13+. Hotkey (Control-Option-Space) transcribes on device, optionally captures selection/screen text as document chips, and posts one message to a chosen desk agent.

```bash
npm run build:macos
```

Open `dist/macos/INTx.app`, set the host, sign in (`intx://` or loopback callback), pick the desk agent.

## Layout

```
src/client/      React UI (agents, apps, tools, workflows, activities, settings, shell, chat)
src/app-runtime/ Sandboxed app frame (React, Mantine, ECharts)
src/extension/   Chrome side panel
src/macos/       Mac menu-bar companion
src/worker/      Hono API, OAuth, PlatformAgent, TurnWorkflow, MCP
src/tools/       Tool plugins
src/widgets/     Chat and app widgets
migrations/      D1 SQL
```

Coding decisions and the detailed product spec for agents: [AGENTS.md](AGENTS.md). Notes in `internal/` are working material, not the product.

## License

[MIT](LICENSE)
