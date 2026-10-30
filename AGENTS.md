# AGENTS.md

Instructions for coding agents working in this repository.

## What this repo is

INTx is an open-source platform for agents. It stays generic. Cloudflare is the deployment platform. Google is the auth mechanism: a person signs in with Google. INTx groups decide which agents that person can open.

A connector is a REST API the deployment can call. An agent may call one only after a person grants it. An artifact is the interface of an agent, read-only or interactive, rendered by the platform. It has no share list of its own. The people who can open the agent can open its artifact.

Files in `internal/` are raw notes and use cases. They do not narrow the product. The README and this file are the spec. When they disagree with a note, follow the README and this file.

## Decisions already made

- People sign in with Google OAuth. INTx has no password store and no second user directory.
- Login scopes are `openid`, `email`, and `profile`. Ask for a further scope when a capability needs it.
- An agent is an id in INTx. One Agents SDK object, a Durable Object, exists per person and agent. Chat, a schedule, an API call, a function call, an app call, and an MCP call start the same turn on that object. The turn is a Workflow. It reads the agent and the input from D1, and for a chat or a schedule it reads the messages from the object. It finishes after the caller disconnects. `schedule()` only starts the turn. Connector runs still use `startRun`, and the steps of that run are their own Workflow. An MCP call does not add a chat message. The object keeps a private SQLite database. Creating the object creates the chat table. That table holds the messages and, on a reply, the tool steps and the reasoning. The model cannot change or drop it. The turn can create and change its own tables, write rows, and query them, and it includes that schema. A name that starts with cf_, sqlite_, or __cf is refused. The first time the chat is opened, messages that were stored in D1 are copied onto the object. Those rows stay in D1, so a run that did not record its progress can still show the tool steps from that reply. Runs, turns, tool calls, and timing stay in D1. Activities reads those runs. INTx leaves that database off the app. Durable Objects Data Studio opens it for the PlatformAgent namespace. The object name is the owner id, a colon, and the agent id.
- A connector declares its base URL and the requests an agent may make. Its credential is a Worker secret. The agent gets a tool that performs those requests. The tool checks the grant first.
- Before a call, INTx checks that this agent was granted this capability. A failed check stops the call. An external API, and Google for a Google resource, keep their own access rules.
- A tool is instantiable or private. Instantiable tools are a code tool, an API request, a PG connector, an MCP server, a Dropbox account, and a Trello account. **New tool** offers those six. Each save creates an instance with a generated id. The id is unique, it is not shown, and it is not edited. The model calls that id. An MCP server is selected as one tool, and the model calls the tools that server lists. Each of those ids is generated, it is not shown, and it is not edited. The list shows the name. Private tools are INTx Agents and INTx Store. They are not created, their settings are read only, and they are not exposed to MCP. Selecting a tool shows its payload in the main area. A code tool has no service. Its source is an editor. Save writes that source, and Test runs the saved source. Any other tool calls its service, then runs follow-up code in the same kind of Worker. data is the service response. The default follow-up returns data. That source is an editor. Build can revise it, and Save writes it. An MCP server shows the tools that server lists, and its follow-up runs on each of those results. A code tool's right sidebar has Build, Test, Triggers, and Settings. An API tool, a PG tool, an MCP server, a Dropbox account, and a Trello account have Build, Test, Triggers, and Settings. A private tool has Build and Settings. Test stays at the top of the panel. Each input starts as one line and grows. Test runs the tool with that input and shows what it returns. A code tool shows the source result. Any other tool shows the follow-up. Test stays when Editing is closed for Tools. Settings edits the name and description, names Worker secrets, enables the tool, and deletes it. Triggers sets more ways to run it. Schedule uses a five-field cron in UTC and an optional JSON object of arguments. An MCP server names the remote tool in that object. API accepts POST /api/tools/<id>/run with Authorization: Bearer <token> and that arguments object. An MCP server accepts {"name":"<tool>","arguments":{}}. The response is the JSON the tool returns, the same object Test shows. The token is shown once, when it is created or rotated, and it is stored as a hash. Webhook receives a POST when a schedule, an API call, an agent call, an app call, or an MCP call finishes. The JSON body is toolKey, trigger, input, output, status, and error. Function includes an enabled tool on every agent turn, including when that agent has not checked it. An app still calls the tool only when the app has checked it. MCP lets an external client call the tool. It stays off until it is turned on, and the tool must also be enabled. A private tool has no Triggers tab. The tool starts off. Schedule, API, webhook, function, and MCP stay off until they are turned on. An agent then chooses which enabled tools it can call. Until that choice is saved, no tool from that list is injected, except a tool whose Function trigger is on. The agent's private database is available on every turn. A code tool and an API tool can name a list of secrets. A PG tool names one connection. A Dropbox account names an app key, an app secret, and a refresh token. A Trello account names an API key and a token. An MCP server names an https URL and, when the server asks for a bearer token, one secret. The name starts with `TOOL_`, `HTTP_`, `POSTGRES_`, `MCP_`, `DROPBOX_`, or `TRELLO_`. `run` reads the value from `env`. The value stays out of D1, Settings, the client, and the model. Add each name to `secrets.required`. An API tool stores a method, a URL, literal headers, and a body. A `{name}` in an HTTP path, query, or body is an argument, and the host stays fixed. An MCP URL stays fixed too. When an agent or an app selects that server, the turn lists its tools and the model calls those. At most 40 are offered. Test calls one of them. With the MCP switch on, an external MCP client sees those tools. The template's own id is not offered.
- A code tool is a record. Build is a chat. Later messages revise it. The app/tools model returns a name, a description, parameters, and one JavaScript function, `run(args, secrets)`. `secrets` is an object of the named Worker secrets, filled when the tool runs. A turn that changes the tool saves that definition. Saving from the editor writes the source on its own. The chat keeps every message. On a call, the Worker Loader binding `LOADER` runs that source in a new Worker. That Worker receives the arguments and those secret values, and returns JSON. It has no other `env`, no D1, and no session. It can call fetch for an http or https URL. Each call loads a new Worker, so one call cannot leave values for the next. Deleting a code tool removes it.
- An artifact is the agent's interface. The owner can open the agent, and so can a member of a group that includes it. The artifact follows that access. It has no share list of its own. Groups are records in INTx. Google Workspace is not read, and no directory scope is requested.
- A group grants agents and apps, records tools, and grants widgets. Text is granted to every person and cannot be turned off. It also records which of Apps, Agents, Skills, Tools, Tables, Activities, and Settings its members can open, and Editing for each of those sections. Editing is how an item in that section is changed. A person in more than one group can open the union of those sections, and can edit a section when any of their groups allows it. A person in no group can open and edit Apps, Agents, and Skills. A new group includes Apps, Agents, and Skills, with Editing on. A group that already exists keeps its sections until Skills is checked, and keeps Editing on for the sections it already opens. An admin in `ADMIN_EMAILS` can open and edit every section. A direct request for a closed section is refused. While Editing is closed for a section, New stays hidden and a direct edit is refused. On an agent, editing still stays with the owner. Membership is one or more groups per person. Agent settings, triggers, tool selection, and delete stay with the owner, in a right sidebar on that agent: Settings (name, instructions, model, JSON reply, and delete), Tools, and Triggers. A group member opens the agent's chat. While a chat or a schedule is running, the reasoning and tool calls received so far are shown in the thread, and the finished reply replaces them. An assistant reply with no JSON reply is one widget object. The text widget is `{"type":"text","content":"..."}`. `content` is markdown, and chat renders that widget. In an agent chat, `@` lists the apps that person can open. A message that names one with `@name` tells the turn that app's id, name, and input model when it has one. When showing the page is the answer, the reply is `{"type":"app","content":"<id>"}`. An `input` object on that reply carries the model's fields. Chat renders that app in a sandboxed frame and passes the object in as `intx.input`. The frame calls tools and agents the same way the Apps page does. Opening the frame still requires that this person can open that app. A schedule, an API call, a function call, and an MCP call do not name an app. The widget prompt lists text, selection, and select. Another widget is added when this person may use it. The app widget is added when a message names an app and this person may use that widget. A person in no group may use every widget. A person in a group may use Text and the widgets any of their groups allow. A group that already exists includes the App widget. A new group does not, until it is checked. The app chat, the tool chat, and the follow-up chat use that same widget prompt. A schedule, an API call, a function call, and an MCP call use Text only. A saved JSON reply is that object's fields instead, shown as text. Hover a reply to copy its text or see when it was sent. Anyone who can open the agent can fork that reply into a new agent they own. The fork copies instructions, model, JSON reply, tool choice, and the messages up through that reply. Triggers stay on the original. Clear in the composer removes the messages and leaves the agent. It waits until the agent is not running. Pasting an image in the composer adds a preview above the draft. Each later paste adds another. PNG, JPEG, GIF, and WebP are accepted, up to 8 MB each. Sending the text leaves those previews in the composer. A run does not consult the group's tool list yet.
- Activities lists agent runs for anyone who can open that section. The list is agents that have a run. Owner and launcher narrow it. Owner is the person who owns the agent. Launcher is the person who started a chat, an app call, or an MCP call, the agent that made a function call, or Schedule or API when no person started it. Selecting an agent lists its runs and shows that agent in the right sidebar: its name, its owner, whether a run is going, when it last ran, who started that run, and how many runs are listed. Selecting a run shows that run: status, how it started, when it started and finished, how long it ran, the tools it called, how many times the model was called while tools were still available, the input, and the output or error. Selecting that run again clears it, and the sidebar shows the agent. A run that did not save the tools or those model turns shows that they were not recorded. Activities does not change a run. A person in no group does not open it. A new group does not include it. A group that already exists does not include it until it is checked.
- An invitation names an email, member or guest, and one or more groups. Guest invitations require the guest-access setting, which is off by default. The accept link is shown to the admin once. Mail is not sent. Acceptance adds that Google account to those groups. Sign-in still accepts any Google account.
- D1 holds people, groups, memberships, group app grants, group widget grants, code app tool and agent choices, invitations, apps, app versions, app records, agent records, skills, skill files, skill shares, crafted tools, crafted tool messages, tool instances, connectors, grants, artifact records, MCP clients, authorization codes, and MCP grants. The Agent object holds the schedule and the current run. Chat uses the model saved on the agent. Settings lists the models each provider offers, and an agent chooses from every provider that is ready. A new agent starts on the app/tools model, and that choice stays on the agent. Until that model is saved, a new agent starts on the first Cloudflare model. Cloudflare Workers AI needs no API key. OpenAI and Anthropic are optional. Their keys are the Worker secrets `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`. A provider is ready when that secret is set and Settings lists at least one of its models. The key stays out of D1, Settings, the client, and the model.
- An app is a page generated for its owner. New app creates one with a default name, an empty page, and the chat. Later messages revise it. The model returns a React component. The Worker compiles it. Settings chooses that model from the models the deployment offers. Until that choice is saved, apps, new tools, and new agents use the first Cloudflare model. The source, the compiled component, the chat, and an input model are stored on the app. The input model stays empty until the person asks for one. It is a list of up to 16 fields. Each field has a name, a type of text, number, or yes or no, and a description. Settings shows it. The page reads `intx.input`, an object of those fields, or null. When Build needs a choice before it can write the page, the reply is a selection widget or a select widget instead of text. A selection widget is for at most 5 options. The chat renders a checkbox for each option when `multiple` is true, and a radio button when it is false. A select widget is for more than 5 options. The chat renders a dropdown. `multiple` true keeps every chosen option, and `multiple` false keeps one. The chosen label is the next message. The page can also render `intx.Selection` or `intx.Select` with that same model, and `onChange` receives the chosen values. A turn that changes the page or the input model commits that source and model as a version. The compiled page stays on the current version and is rebuilt when an older version is opened. History lists those versions. Opening one shows that page and the chat up to the next change. A new message from an older version removes the later ones. The page is shown in a sandboxed frame that does not receive the parent origin. The same frame can appear in an agent chat when a reply names this app. The frame loads a separate runtime of React, Mantine, and Mantine dates, not the app bundle. It cannot open its own network connection. The sidebar has Build, History, Tools, Agents, and Settings. Settings renames the app, shows its input model, and deletes it. Tools and Agents list every tool enabled on the deployment and every agent this person can open, with a checkbox on each. A tool shows its name and starts unchecked. An agent starts unchecked. Checking one saves that choice on the app. The system prompt names the checked tools and agents. A call from the frame is a message to the page. The page asks INTx, with the signed-in session, to run one checked tool or one turn of one checked agent. Until a tool choice is saved, no tool is included. A new app includes no agents. An app that has never saved an agent choice still includes every agent this person can open. INTx returns only the result. The frame does not receive the session, a token, or a tool secret. That agent call does not add a message to the agent's chat. The INTx Store tool (`intx_store`) keeps one JSON object for the app or agent that calls it. The INTx Agents tool (`intx_agents`) lists the agents this person can open, creates one they own, and starts a turn on it. The page or the agent defines the shape and when to save. The server keys an agent row by that agent id. An app row uses scope app and is keyed by the app id, so everyone who can open the app shares it. Scope user keys the row by the app id and the signed-in person. The page does not send a user id. When the person asks the builder to save, the builder asks which scope before it returns the page. Tables lists every saved record for anyone who can open that section. A built-in app is included, and the list marks it built in. A member of a group that includes an app can open it. Editing stays with the owner. The right sidebar stays hidden for a member. An app can also ship in `src/apps`, one folder each, and it uses the same frame. An admin sees Tools and Agents on that page and saves the choice for the deployment. Until tools are saved, the page calls none. Until agents are saved, the page can call every agent the signed-in person can open. A tool call is allowed when that key is saved and the tool is enabled. An agent call is allowed when that id is saved, or when no agent choice is saved yet, and this person can open the agent. The page cannot be renamed, revised, or deleted, so Build, History, and Settings stay hidden. Someone who is not an admin does not see that sidebar. An admin can open every app in that folder. Someone in no group can open every app in that folder. A person in a group can open one when the group includes it. A run still does not consult a group's tool list.
- A skill is a collection of files. Skills lists the skills this person owns, and skills shared with a group they belong to. New skill offers New empty and Import. New empty creates one with a default name and a markdown page. Import reads a folder or a zip. The markdown file is shown in the main area. Source shows that markdown. Preview shows any frontmatter in its own block, then renders the rest. A file named SKILL.md is that page when the collection has more than one markdown file. The other text files are listed under Files. The right sidebar has Files and Settings. Settings renames the skill, edits its description, and deletes it. Share, in Settings, lists every group. A group stays unchecked until the owner checks it. A member of a checked group can open the skill and use `/name`. The list, the page, and the slash picker mark it Shared. They cannot change it. New skill, saving the markdown, and that sidebar stay closed when Editing is closed for Skills. Share stays with the owner. The name is the slash command. In an agent chat or an app chat, `/name` adds that markdown and the other files to the instructions for the person who sent the message. A skill they own is used when a shared skill has the same name. A schedule, an API call, a function call, and an MCP call do not. A skill belongs to the person who created it.
- An external MCP client connects to `/mcp`. INTx is the OAuth 2.1 authorization server for that connection. The person approves the client with the existing Google session. The grant stores that user id. No new Google scope is requested, and there is no second user directory. The token can call a tool only when that tool is enabled and its MCP trigger is on, except INTx Store and INTx Agents, which are never exposed. It can call an agent only when that agent's MCP trigger is on and this person can open the agent. Both switches stay off until someone turns them on. The call checks that account again. A group's recorded tools are still not consulted. `@modelcontextprotocol/server` speaks streamable HTTP. `zod` describes each tool's arguments.
- A Google account per agent, a platform service account, and domain-wide delegation stay optional later paths.
- The Apps, Agents, Skills, Tools, and Tables sidebars list each item by when it was created, oldest first. A filter matches the name. A built-in app and a private tool follow the created items, by name. A table row uses the time it was first written.
- Admins are Google accounts listed in the deployment secret `ADMIN_EMAILS`. The check uses the signed-in email. An admin can open Apps, Agents, Skills, Tools, Tables, Activities, and Settings. System settings live in D1. Settings edits the models each provider offers, the app/tools model a new agent starts on, the groups, the invitations, the people who have signed in, and whether guest invitations are allowed. A group can open Settings, Tools, Tables, or Activities for someone who is not an admin. An empty Cloudflare list uses the `AI_MODEL` var. The model an agent runs is stored on the agent.

## Open

These are named so a later change can pick them. Do not invent a default while doing other work.

- How a deployment tells a personal Google install from an organization install.
- How a personal install assigns groups when any Google account may sign in.
- Which transport sends an invitation email.
- Whose membership limits tools on a chat, a schedule, an API call, or a function call.
- How to tell a guest Google account from an account inside the organization.

## Layout

```
src/client/     React UI
  agents/       Agent list, chat, and settings
  activities/   Agent runs
  interfaces/   App pages
  skills/       Skill files
  tools/        Tool list, definition, and settings
  tables/       App store records
  settings/     Admin settings
  invite/       Invitation accept page
  shell/        App shell
  theme/        Accent and Mantine theme
  chat/         Chat panel and mentions
src/interface-runtime/ React and Mantine for an app frame
src/extension/  Chrome side panel that runs the client
src/worker/     Hono API, Google OAuth, PlatformAgent, RunWorkflow
  auth/         Sign-in, session, admins
  access/       Groups, invitations, sections
  agents/       Agent object, turns, fork, private store
  chat/         Messages, prompt, steps
  llm/          Model calls
  tools/        Tool instances, code tools, and triggers
  mcp/          MCP server
  interfaces/   App pages
  skills/       Skill files
  activities/   Agent runs
  triggers/     Schedule, API, function, and MCP triggers
  connectors/   Connector runs
  settings/     System settings
src/tools/      Tool plugins, one folder each
src/apps/       Apps that ship with the deployment, one folder each
src/widgets/    Chat reply widgets and the app selection and select widgets, one folder each
migrations/     D1 SQL
```

`wrangler.jsonc` and `.dev.vars` are local and gitignored. The tracked templates are `wrangler.jsonc.example` and `.dev.vars.example`.

## Commands

```bash
npm run dev                 # http://localhost:5173
npm run build
npm run build:extension    # Chrome side panel in dist/extension
npm run deploy              # build + wrangler deploy
npm run cf-typegen          # regenerate binding types from wrangler.jsonc.example
npm run db:migrate:local
npm run db:migrate:remote
npm test
```

## Stack

- TypeScript, ESM, Node.js 22 or newer
- React UI with Mantine (`@mantine/core`)
- One Worker for the API and the UI static assets
- Agents SDK (`agents`), D1, Workers AI
- Google OAuth (authorization code) for sign-in
- A dependency only when a change needs it, with the reason stated in the change

Prefer current Cloudflare and Google docs over memory for APIs, scopes, bindings, limits, and configuration. A new Worker uses a current compatibility date and turns on logs and traces.

## How to work here

- Read this file and the README before adding code.
- Write repo text in English, including notes in `internal/`.
- Keep the platform generic. A use case in `internal/` can exercise a feature. It does not rename the product or decide the domain model.
- Keep a change small enough to explain: what it owns, what it reads, and what it writes.
- Match the style of the file you are editing.
- Name every new OAuth scope in the change, and request it when the feature needs it.
- Keep secrets out of the repo. Commit example config only. A real account id, OAuth client, or connector credential stays in local Wrangler config, `.dev.vars`, or Wrangler secrets.
- Keep connector credentials and Google refresh tokens out of logs, traces, prompts, the artifact, and the client.
- Never open a browser to test. Testing the app is a manual activity for the person working in this repo. Verify with `npm test`, `npm run build`, and by reading the change.

## What to leave alone

- Leave a use case's nouns out of the public docs and out of the schema.
- Leave the artifact's audience on the agent. A group grant is access to that agent, not a second share list on the artifact.
- Do not read Google Workspace groups or request a directory scope.
- Do not give an app frame the parent origin, the session, or the app bundle. The frame's React and Mantine runtime is a separate asset.
- Do not pick a mail transport, an install-kind rule, or a tool-grant subject except in a change about that choice.
- Keep per-agent Google accounts, service accounts, and domain-wide delegation out until a change asks for that path.
- Keep `internal/` as working notes. Public behavior belongs in the README.
- Do not start the dev server to click through the UI, and do not drive a browser against it.

## Done means

A change is done when it fits these decisions, secrets stay out of the repo, and the README still describes the generic platform.
