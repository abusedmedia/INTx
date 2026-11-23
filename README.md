# INTx

Open-source platform for agents. Cloudflare runs it. Google signs people in.

A person signs in with Google and decides what each agent may use. The agent runs on Cloudflare, from chat or on a schedule. It can call tools the deployment enables. The owner can open the agent, and so can anyone in a group that includes it.

INTx is self-hosted. Each deployment uses its own Cloudflare account and its own Google OAuth client.

## First version

1. Sign in with Google (`openid`, `email`, `profile`).
2. **New agent** in the sidebar opens a modal for the name and instructions. Dictate appends speech to the prompt, and **Assist** drafts or refines it with the app/tools model. The modal starts from the prompt saved in Settings → Agents, or the deployment default. The list starts empty.
3. Select an agent and chat. Each agent has **instructions** (a system prompt) that INTx sends on every model call. Replies stay in that agent's history. Opening the chat loads the latest messages, and Load older messages prepends earlier ones when more remain. A reply is one JSON object with `type` and `content`. The default type is `text`, and `content` is markdown, which chat renders. Type `@` in that chat to name an app you can open. When the reply shows that page, chat renders it in the thread. The widget prompt lists text, selection, and select. The tasks widget is added when this person may use it; it is a checklist, and Update sends the new markdown checklist as the next message. The app widget is added when a message names an app and this person may use that widget. The app chat, the tool chat, and the follow-up chat use the same selection and select shapes when a choice is needed, and keep their own reply format for the page, the tool, or the follow-up. Hover a reply to copy its text, see when it was sent, or fork the chat. Selecting text in a text reply opens a prompt beside that selection. Enter sends that prompt with the selection in quotes as the next message. Fork creates a new agent you own, with the same instructions, model, and tool choice, and with the messages up through that reply. The original chat stays as it is, including its schedule, API, webhook, and function settings. **Clear** removes the messages and leaves the agent. It asks once. Hover a message you sent to edit it. Submitting the edit removes that message and every message after it, then sends the edited text. Clear and an edit wait until the agent is not running. While a message is being sent, or a turn is still running, Send becomes Stop. Stop ends that turn. The message stays, and the reply is not saved. **Dictate** records the microphone and transcribes it with Workers AI Whisper (`@cf/openai/whisper-large-v3-turbo`). That call always uses Cloudflare, including when chat is set to OpenAI or Anthropic. **Settings → Theme** can turn on **Live dictation**. When it is on, chat offers **Live** next to Dictate. Live streams the microphone to Deepgram Nova-3 (`@cf/deepgram/nova-3`) over a WebSocket and fills the draft with interim text while you speak. Nova is billed per audio minute on Workers AI; Whisper stays the default and stays available. **Send dictation** is on by default and submits the transcript as the next chat message. **Paste** an image copied from another app to show it above the composer. Each later paste adds another image. PNG, JPEG, GIF, and WebP are accepted, up to 8 MB each. Sending the text leaves those previews in the composer. A chat message stays within 4000 characters. A paste that would push the draft past that limit becomes a document chip above the composer instead: the title is the first line, and the chip shows the character count. **Attach** picks a text file (.txt, .md, .csv, .json, and similar) the same way, with the file name as the title. A PDF, image, HTML, or Office file is converted with Workers AI `toMarkdown` into that same document chip. When documents are off, Attach still previews an image like paste. Send may include only chips. At most five documents attach to one message, each at most 200,000 characters. The stored message keeps the short note. Each document is stored on that agent's object beside the chat. The thread shows the same chip; opening it loads the text. The turn names those documents for the model. The model reads a slice with `document_read`. Clear, an edit that drops that message, and deleting the agent remove those documents. A fork copies the documents for the messages it keeps.
4. Admins open **Tools**. The sidebar lists code tools, API tools, PG tools, MCP servers, Dropbox, Google Drive, Trello, HubSpot, and Bridges. **New tool** is a menu: New Code Tool, New API Tool, New PG Tool, New MCP Tool, New Dropbox Tool, New Google Drive Tool, New Trello Tool, New HubSpot Tool, and New INTx Bridge. Each saves an instance with a generated id, turned on. The id is not shown and cannot be edited. The model calls that id. An MCP server shows the tools that server lists, and the model calls those. When the server asks for OAuth, **Connect** opens its sign-in, and the tools appear after that. The payload stays in the main area. A code tool has no service. Its source is an editor. Save writes that source, and Test runs the saved source. Any other tool calls its service, then runs follow-up code in the same kind of Worker. `data` is the service response. The default follow-up returns `data`. That source is an editor. **Build** can revise it, and Save writes it. A code tool's right sidebar has **Build**, **Test**, **Triggers**, and **Settings**. Build is a chat, and later messages revise the tool. The app/tools model returns a name, a description, parameters, and one JavaScript function, `run(args, secrets)`. A turn that changes the tool saves that definition. The chat keeps every message. Submitting an edit removes that message and every message after it, then sends the edited text. Stop ends a build that is still running. The message stays, and the reply is not saved. For any other tool, Build revises only the follow-up. An API tool, a PG tool, an MCP server, a Dropbox tool, a Google Drive tool, a Trello tool, a HubSpot tool, and an INTx Bridge have **Build**, **Test**, **Triggers**, and **Settings**. An INTx Bridge picks one surface in Settings: Current User, Agents, Apps, Tools, Agent Activity, App Activity, or Tool Activity. Current User returns the signed-in person's id, email, name, admin flag, createdAt, lastLoginAt, lastAccessAt, groups, open sections, and sections they may edit. Agents lists the agents that person can open. Apps lists those apps with built-in, folder, starred, public, and input model. Tools lists enabled instantiable tools on the deployment. The person comes from the call, not from arguments. Agent Activity lists recent runs of agents that person owns. App Activity lists opens of apps that person owns. Tool Activity lists recent calls of enabled tools. App Source returns one app's component source plus provider, model, input, tools, and agents. Agent Activity, App Activity, Tool Activity, and App Source also need the Activities section for that person. On an agent schedule or API turn, person-scoped bridges use the agent owner; Activities still lists those runs as Schedule or API with no launcher person. A tool's own Schedule or API trigger has no person; person-scoped surfaces then return an error. Tools still reads the deployment. A private tool has **Settings** only. It has no Build panel and no transform editor. Test stays at the top of the panel. Each input starts as one line and grows. Test runs the tool with that input and shows what it returns. A code tool shows the source result. Any other tool shows the follow-up. Test stays when Editing is closed for Tools. Settings edits the name and description, preferred or folder placement in the sidebar, names Worker secrets, enables the tool, and deletes it. **Triggers** sets more ways to run it. **Schedule** uses a five-field cron in UTC and an optional JSON object of arguments. A select above the cron offers every hour, every day at 3:00, every day at 8:00, weekdays at 8:00, every Monday at 8:00, and the first day of the month at 3:00. Choosing one fills the cron. The field stays editable. An MCP server names the remote tool in that object. **API** accepts `POST /api/tools/<id>/run` with `Authorization: Bearer <token>` and that arguments object. An MCP server accepts `{ "name": "<tool>", "arguments": { } }`. The response is the JSON the tool returns, the same object Test shows. The token is shown once, when it is created or rotated, and it is stored as a hash. **Webhook** receives a POST when a schedule, an API call, an agent call, an app call, or an MCP call finishes. The JSON body is `toolKey`, `trigger`, `input`, `output`, `status`, and `error`. **MCP** lets an external client call the tool. It stays off until it is turned on, and the tool must also be enabled. A private tool has no Triggers tab. A code tool and an API tool can name a list of secrets. A PG tool names one connection. A Dropbox tool names an app key, an app secret, and a refresh token. A new one uses `DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, and `DROPBOX_REFRESH_TOKEN`. It refreshes an access token and calls that Dropbox account. A Google Drive tool names a client id, a client secret, and a refresh token. A new one uses `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET`, and `DRIVE_REFRESH_TOKEN`. It refreshes an access token and calls that Google account. A Trello tool names an API key and a token. A new one uses `TRELLO_API_KEY` and `TRELLO_TOKEN`. The token does not expire. It calls that Trello member. The value stays on the Worker. A code tool runs in its own Worker. That Worker receives the arguments and the named secret values, and returns JSON. It has no other bindings, no D1, and no session. It can call fetch for an http or https URL. INTx Agents and INTx Store are private channels. They are not listed in Tools and are not checkboxes on an agent or app. They are not exposed to MCP. INTx Store is for apps only and is always available there. An API tool stores the method, URL, literal headers, and body. A `{name}` in the URL path, the query, or the body becomes an argument the model fills in. The host stays fixed. An MCP server stores an https URL, and that host stays fixed too. A turn lists that server's tools, up to 40, and the model calls those. Test calls one of them. The template folders are not listed. An instance stays off until it is enabled. Schedule, API, webhook, function, and MCP stay off until they are turned on in Triggers. Deleting it removes those selections. **Settings** holds the rest. **Theme** sets the deployment accent color and whether live (Nova-3) dictation is offered in chat. **Groups** creates groups, adds people who have already signed in, and records agents and tools for each group. **Invitations** creates a link that adds a Google account to groups. **Users** lists the Google accounts that have signed in. The edit icon shows the account and sets its groups. Removing one deletes that account, its agents, its apps, and its group memberships. The signed-in account cannot be removed. **Agents** saves the prompt and the model a new agent starts with. Until a prompt is saved, a new agent starts with "You are a helpful assistant. Answer clearly and concisely." Until a model is saved there, a new agent starts on the app/tools model. **Model** lists the models each provider offers: Cloudflare Workers AI, OpenAI, and Anthropic. An empty Cloudflare list offers `AI_MODEL` from Wrangler config. OpenAI and Anthropic are ready when their Worker secret is set and at least one model is saved. `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` stay on the Worker and are never stored in the database or returned to the browser. Cloudflare is always ready.
5. In chat, the model may call the tools selected for that agent. Each tool call is saved with the reply and shown above it: the tool name, any text the model wrote with the call, and the result. When the provider returns a chain of thought, that text is shown above the tool calls as **Reasoning**. Anthropic returns it when extended thinking is enabled. OpenAI returns a reasoning summary from the Responses API when the model supports one. Workers AI shows it when the model returns a reasoning field or `<think>` tags. A model that does not return reasoning still answers, with no Reasoning block. While a chat or a schedule is running, that reasoning and each finished tool call appear in the thread as they arrive. The line under them says Thinking, or names the tool being called. The finished reply replaces that live view.
6. With an agent you own open, the right sidebar has **Settings**, **Tools**, **Agents**, **Triggers**, and **Database**. Settings edits the name, preferred or folder placement in the sidebar, the instructions, and the model, and deletes the agent. Instructions use the same dictation and **Assist** panel as **New agent**. The model list includes every model from every ready provider. Tools lists every enabled instantiable tool by name. Each starts unchecked, and checking one saves that choice on the agent. Until that choice is saved, the agent calls no tools. Agents lists other agents this person can open; checking one lets this agent ask it in plain language and, by default, selects every enabled database call on that agent. Nested checkboxes grant individual calls. Triggers sets more ways to run it. A group member sees the chat only. The owner sees the chat only while Editing is closed for Agents. Settings → Agents saves the prompt and the model a new agent starts with, and that choice stays on the agent. Until a prompt is saved, a new agent starts with "You are a helpful assistant. Answer clearly and concisely." Until a model is saved there, a new agent starts on the app/tools model. Until that model is saved, a new agent starts on the first Cloudflare model. Chat and schedule replies are widget objects. The text widget is `{"type":"text","content":"..."}`, and `content` is markdown. The app widget is `{"type":"app","content":"<id>"}`, and chat renders that page. When the app has an input model, the object may also include `input`. **Schedule** uses a five-field cron in UTC and an optional input. A select above the cron offers every hour, every day at 3:00, every day at 8:00, weekdays at 8:00, every Monday at 8:00, and the first day of the month at 3:00. Choosing one fills the cron. The field stays editable. The input and the reply are added to that agent's chat. **Test** starts a run with the input in the field, the same way a schedule does. An empty input is sent as "Scheduled run." **API** accepts `POST /api/agents/<id>/run` with `Authorization: Bearer <token>` and `{ "input": "..." }`. When API is on, a JSON reply schema is required: any JSON Schema object. The run output is JSON matching that schema. An app that checks this agent calls it the same way without a token and receives that JSON. The response is the run id and status `running`. The turn continues after that response. `GET /api/agents/<id>/runs/<runId>` with the same token returns the status, output, and error. The token is shown once, when it is created or rotated. It is stored as a hash. **Webhook** receives a POST when a chat reply, schedule, API call, or function call finishes. The JSON body is `agentId`, `runId`, `trigger`, `input`, `output`, `status`, and `error`. Other agents call this agent when they check it on their Agents list. **MCP** lets an external client call this agent. It stays off until the owner turns it on. An MCP call returns plain text, not a widget object. **Database** shows the agent's private tables and columns (not reserved chat tables), and saves named calls for apps and for other agents that grant them. Opening that panel loads the current shape. Each call has a name, an input, one statement, values, and an output, and it stays off until the owner turns it on. The owner can also ask in chat; the reply is a database proposal, and Confirm creates the table and saves those calls. The input is a JSON object of up to 16 fields, each text, a number, or yes or no. A field left out of `required` can be omitted. The output is one object, which is one row, or a list of those objects. The statement is one SELECT, or one INSERT, UPDATE, or DELETE that uses RETURNING. Values name the input fields in the order of the `?` placeholders. Column names match the output fields. An app or agent that grants a call runs `intx.callAgentDb` with the agent id, the call name, and that input (or the matching tool on an agent turn). INTx runs that statement on this agent's database and returns the output. No model turn runs, and the call does not add a chat message. A call saved earlier with no name still runs when it is the only granted one and the page leaves the name out.

## How a turn runs

Chat, a schedule, an API call, a function call, a call from an app, and a call from an external MCP client start the same turn. The agent stores the input and starts a Workflow. The Workflow reads the agent, the tools, and, for chat and a schedule, the messages. When a chat message names an app this person can open with `@name`, the turn tells the model that id and name, and the input model when the app has one. It does not need the caller to stay connected. The reply is saved when the turn finishes. Until then, a chat or a schedule stores the reasoning and tool calls it has already received, and an open chat shows them. For chat, a schedule, and a function call, that output text is a widget object. For an API call or an app call, it is JSON matching the API trigger schema. For an MCP call, it is plain text. The text widget stores markdown in `content`. The app widget stores an app id in `content`, and may store `input` when that app has an input model. Chat renders that page and gives the object to it. A webhook, when one is set, receives that result.

The same turn can create, change, and query tables in that agent's private SQLite database. A saved database call runs one statement on that database for an app, with no model turn. The turn includes the current schema, so a later message on any trigger sees the columns that remain. Adding a column leaves existing rows empty until they are written. Dropping a column removes those values. A name that starts with `cf_`, `_cf_`, `sqlite_`, `__`, or `pragma` is refused, so chat, meta, document, and Agents SDK tables stay off the model. Creating the agent creates a chat table in that database. The table holds the messages and, on a reply, the tool steps and the reasoning. The model cannot change or drop it. Pasted chat documents live in a separate reserved table on the same object. The model reads them with `document_read` and cannot change or drop that table. Messages that were stored in D1 are copied there the first time that chat is opened. Those rows stay in D1, so a run that did not record its progress can still show the tool steps from that reply. Runs stay in D1, including status, turns, tool calls, and timing, and Activities still reads them. INTx leaves this database off the app. Durable Objects Data Studio on the Cloudflare account opens it from the PlatformAgent namespace. The object name is the owner id, a colon, and the agent id.

On a deployed Worker the turn finishes on Cloudflare after the browser closes. Locally, `npm run dev` is the Worker, so the turn finishes while that process is running.

A signed-in person creates an agent with `POST /api/agents`. A bearer token starts a turn with the run route above. That turn is the same one chat uses.

## How access works

| Party | Job |
| --- | --- |
| Google | Signs the person in. |
| INTx | Names each agent. Stores groups and the agents and tools each group records. Opens the agent's chat for the people who can open that agent. |
| Cloudflare | Runs the app, the agent, and the schedule. |

A tool secret stays on the Worker. The model and the browser never receive it.

## Groups

Groups are created in INTx. Google does not provide them, and this version does not request a directory scope. A person may belong to more than one group.

The person who creates an agent owns it. That person can change its settings and delete it. A member of a group that includes the agent can open it and use the same chat. Settings and delete stay with the owner.

**Settings** uses the same sidebar as Agents and Apps. Theme, Groups, Invitations, Users, Agents, and Model are the sections. Groups lists each group, and **New group** creates one with a default name.

A group records which of Agents, Apps, Tools, Activities, and Settings its members can open. Activities lists agent runs, app opens, and tool calls, and does not change them. Agent runs show model, tokens, and cost when recorded (from Settings model rates). The page switches among Agents, Apps, and Tools. An app open is recorded when the page loads, including a public page. When the person asks, the builder calls intx.activity(name) to record a named activity, such as a tab, in that same list. A tool call records who ran it, how it started, and whether it finished, without the input or the output. An admin listed in `ADMIN_EMAILS` can filter Agents and Apps by Owner. Anyone else sees only agents and apps they own, and the Owner select stays hidden. Tools are listed for the deployment. Tool calls stay hidden from the Owner filter. A group that already exists does not include Activities until it is checked. Each section has its own Editing checkbox, which is how an item in that section is changed. A person in more than one group can open a section, or edit it, when any of those groups allows it. Someone in no group opens no section. An admin listed in `ADMIN_EMAILS` can open and edit every section. A closed section stays out of the header and the sidebar menu, and a direct request for it is refused. While Editing is closed for a section, its edit controls and New stay hidden, and a direct edit is refused. On an agent, editing stays with the owner. A new group includes Agents and Apps, with Editing on.

The group editor also adds people who have already signed in, and checks agents, tools, apps, and widgets. The tool checks are saved. A run does not consult them yet. The agent still calls the tools enabled for the deployment and selected on the agent. The app checks let members open those apps. The owner of a generated app can still open it, and editing stays with that owner. The widget checks let members receive those replies. Text is included for every person and cannot be turned off. A person in no group can use every widget. A person in a group can use Text and the widgets any of their groups allow. A group that already exists includes the App widget. A new group does not include App or Tasks, until they are checked. A schedule, an API call, a function call, and an MCP call use Text only. The group also has **App Builder exposed in MCP**. It stays off until it is checked. When it is on, people in that group see App Builder tools on the external MCP server. An admin always has those tools.

**Settings → Users** lists every Google account that has signed in. The edit icon opens that account and sets the groups it belongs to. Remove deletes that account, its sessions, its group memberships, and the agents and apps it owns. The signed-in account has no remove button. Sign-in still accepts that Google account again.

## Invitations

**Settings → Invitations** lets an admin invite a Google email onto one or more groups. The invitation is a member or a guest. Guest invitations stay unavailable until guest access is turned on. That option is off by default.

Creating an invitation shows a link once. INTx does not email it. The person opens the link and signs in with that Google account. INTx adds the account to the groups named on the invitation.

Sign-in still accepts any Google account. Closing sign-in to invited people waits on a way to tell a personal Google install from an organization install. A personal install also has no automatic group for someone who signs in without an invitation.

This version does not check that a guest account is outside a Google organization. It only stores the kind the admin chose, and it blocks guest invitations while guest access is off.

An app is a page the model writes through a chat. **New app** creates one with a default name, an empty page, and the chat. You describe it, and later messages revise it. The model returns a React component, and INTx compiles it. Settings chooses the app/tools model from the models the deployment offers. Until that choice is saved, apps and new tools use the first Cloudflare model. INTx stores the source, the compiled component, the chat, and an input model, and shows the page in a sandboxed frame. **Preview** shows that frame. **Select**, on that preview, lets the owner point at a part of the page. The next Build message includes the source of that part so the change stays there. **Source** is an editor for the component. Save writes that source, compiles it, and commits a version. **Build** can revise it the same way. The input model stays empty until you ask for one. It is a list of up to 16 fields. Each field has a name, a type of text, number, or yes or no, and a description. Settings shows it. The page reads `intx.input`, an object of those fields, or nothing. Opening the page is recorded. When you ask to track something else, such as a tab, Build calls `intx.activity(name)` and that activity is stored in the same list. When Build needs a choice before it can write the page, the reply is a selection widget or a select widget instead of text. A selection widget is for at most 5 options. The chat renders a checkbox for each option when `multiple` is true, and a radio button when it is false. A select widget is for more than 5 options. The chat renders a dropdown. `multiple` true keeps every chosen option, and `multiple` false keeps one. The chosen label is the next message. The page can also render `intx.Selection` or `intx.Select` with that same model, and `onChange` receives the chosen values. A turn that changes the page or the input model commits that source and model as a version. Saving from Source does the same. The compiled page stays on the current version and is rebuilt when you open an older one. **History** lists those versions. Opening one shows that page and the chat up to the next change. A new message from an older version, or saving the source from an older version, removes the later ones. Submitting an edit removes that message and every message after it, removes the later versions, and sends the edited text. Stop ends a build that is still running. The message stays, and the reply is not saved. The frame loads React, Mantine, Mantine dates, and ECharts from a separate runtime, so the page can use the same components as the rest of INTx, including charts. The frame cannot open its own network connection, and it cannot reach the signed-in session. The sidebar has Build, History, Tools, Agents, and Settings. Settings renames the app, sets preferred or folder placement in the sidebar, shows its input model, publishes it, and deletes it. Public stays off until the owner turns it on. Turning it on gives the app a page at `/pub/` and an id that is not the app id. Anyone with that link can open the page without signing in. That page receives no input. The tools and agents that page can call run for that visit. A save that needs the signed-in person does not. Turning Public off removes the id, and that link stops. Turning it on again creates a new id. Tools and Agents list every tool enabled on the deployment and every agent this person can open, each with a checkbox. A tool shows its name and starts unchecked. An agent starts unchecked. Checking an agent saves that choice and, by default, selects every enabled database call on that agent; nested checkboxes grant individual calls. The prompt names the checked tools, agents, and granted calls, and a button in the page can call only those. Until a tool choice is saved, the page calls no tools. A new app includes no agents. Until an agent choice is saved, the page calls no agents. The page carries that call, INTx checks the signed-in person, and the frame receives only the result. An agent call starts the same turn as any other run, returns the reply to the page, and does not add a message to that agent's chat. `intx.callAgent` sends that turn a string. `intx.callAgentDb` sends the agent id, the call name, and that call's input, and returns that call's output, with no model turn. The prompt lists each granted call. When the person wants a collection of records, Build asks them to confirm an agent, a table, and those calls before it writes the page. Confirm creates that agent, creates the table, saves the calls, checks the agent on the app, and grants those calls. When the app already has an agent with database calls and the person asks to change that collection, Build first asks whether to update that agent or create a new one. Updating Confirm applies the schema change and merges the calls on that agent. INTx Store stays one JSON object for a small value. A public page cannot call a database. The **INTx Store** tool (`intx_store`) saves one JSON object for the app that calls it. Agents use their private database instead, and INTx Store is not offered on an agent. Calling other agents uses the Agents checklist. INTx Agents is an internal channel, not a selectable tool. The page or the agent chooses the shape and when to write. The server keys an agent row by that agent. An app row uses scope app and is keyed by the app id, so everyone who can open the app shares it. Scope user keys the row by the app id and the signed-in person. The page does not send a user id. When you ask the builder to save, it asks which scope before it returns the page. **Settings** lists every INTx Store record for anyone who can open Settings. A built-in app is included, and the list marks it built in. The person who creates an app owns it. A member of a group that includes the app can open the same page. Editing stays with the owner, and the right sidebar stays hidden for a member. An agent chat can show the same frame when a reply names an app this person can open. An app can also ship in `src/apps`, one folder each. It uses the same frame. An admin sees Tools and Agents on that page and saves the choice for the deployment. Until tools are saved, the page calls none. Until agents are saved, the page calls no agents. INTx Store stays available without a checkbox. A tool call is allowed when that key is saved and the tool is enabled. An agent call is allowed when that id is saved, or when no agent choice is saved yet, and this person can open the agent. The page cannot be renamed, revised, or deleted, so Build, History, and Settings stay hidden. Someone who is not an admin does not see that sidebar. An admin can open every app in that folder. Someone in no group can open every app in that folder. A person in a group can open one when the group includes it. A group's recorded tools are still not consulted.

## External agents

Claude, ChatGPT, and Cursor connect to `https://<host>/mcp`. The home page shows that address for this deployment. Apply the database migrations so the deployment has the MCP tables. The client does not send the browser session. It starts OAuth. INTx is the authorization server, and Google still signs the person in. No further Google scope is requested.

The client registers itself, then opens `/authorize` in the browser. INTx uses the Google session when one is already there, and otherwise sends the person through the existing sign-in and back to that page. The consent page names the client and the Google account. Allow stores a grant for that account and returns the client an access token. Later calls send `Authorization: Bearer`. Each call reads that account again.

The client can call a tool when that tool is enabled and its MCP trigger is on. INTx Store and INTx Agents are never exposed. It can call an agent when that agent's MCP trigger is on and this account can open the agent. Both switches stay off until someone turns them on. The tool list shows each tool and each agent by name. The name the client calls is a lowercase form of that name, and the title stays the name as written. The id stays on the call. An agent's entry also includes the start of its instructions. INTx Store keeps one JSON object for the app that called it, and an external client is neither. An agent call is the same turn as any other run. It does not add a chat message. A group's recorded tools are still not consulted.

When **App Builder exposed in MCP** is on for a group this account belongs to, or when the account is an admin, the client also sees six App Builder tools: `apps_guide`, `apps_list`, `app_read`, `app_save`, `app_bind`, and `app_data`. Those tools create and edit apps this person owns. The external client writes the React source and the data proposal. INTx compiles the source, saves the page, and applies the table and database calls. It does not call the app builder model. A compile error does not save. Writes stay with the owner.

The access token lasts one hour. The refresh token lasts 30 days and is replaced when it is used. Signing out of the browser leaves the grant in place, so the client can call while that browser is closed. Removing the account deletes the grant.

The Worker uses `@modelcontextprotocol/server` and `zod` so those clients can speak streamable HTTP and send the tool arguments those schemas describe.

## Stack

| Piece | Choice |
| --- | --- |
| Language | TypeScript, ESM |
| UI | React, Mantine |
| Tooling | Node.js 22+ |
| App and API | One Cloudflare Worker, with static assets for the UI |
| Agent, schedule, and runs | Agents SDK: one Agent per person and agent. The object keeps a private SQLite database for its chat and for the tables that agent creates. Each turn is a Workflow started on that agent. `schedule()` starts the turn. Runs stay in D1. |
| People, groups, invitations, apps, app versions, app records, agent records, crafted tools, crafted tool messages, tool instances, MCP clients and grants | D1 |
| Model | Workers AI is available without a key. Settings lists the models each provider offers and optional USD rates per 1M tokens. Each agent saves the model it uses. Agent runs record tokens and cost; app and tool Build do not. |
| Sign-in and access | Google OAuth for the person. INTx groups for who can open an agent. |
| License | MIT |

## Cloudflare

Deploy steps are in [INSTALL.md](INSTALL.md).

1. Use a [Cloudflare](https://dash.cloudflare.com/) account. The Workers Free plan is enough to start. Workers AI is included with a daily neuron allowance.
2. Install Node.js 22 or newer.
3. From this directory:

```bash
npm install
npx wrangler login
```

`npm install` copies `wrangler.jsonc.example` to `wrangler.jsonc` when that file is missing. `wrangler.jsonc` stays on your machine. The example in the repo has a placeholder database id. It also runs a cron every minute so a tool schedule can fire. Copy that `triggers` block into an existing `wrangler.jsonc`.

4. If `npx wrangler whoami` lists more than one account, set `account_id` in `wrangler.jsonc` to the account that should own the Worker.

5. Create the database and copy the printed `database_id` into `wrangler.jsonc` under `d1_databases[0].database_id`:

```bash
npx wrangler d1 create intx
npm run db:migrate:local
npm run db:migrate:remote
```

6. Local development calls Workers AI on your account, so stay logged in with Wrangler. Set `CLOUDFLARE_REMOTE_BINDINGS=false` only when you want the interface to boot without that call. Questions will fail until remote bindings are on.

7. Deploy after Google is configured:

```bash
npm run deploy
```

The command prints the `*.workers.dev` host. Use that host in the Google redirect URI below, then put the secrets on the Worker:

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET
npx wrangler secret put ADMIN_EMAILS
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put ANTHROPIC_API_KEY
```

`ADMIN_EMAILS` is a comma-separated list of Google account emails, such as `you@example.com,other@example.com`. Those accounts can open **Settings** and change system settings. Everyone else can still use their own agent.

`ALLOW_SIGNUP` is a Worker var in `wrangler.jsonc`. It must be the string `true` to show Google sign-in on the home page. Set it to `false` (or omit a true value) to show a private-tool message there. `/auth/login` still starts Google sign-in.

Each `secret put` deploys a new version. Paste the value when prompted. Do not pass it as a shell argument.

## Google

Sign-in asks Google only for identity: `openid`, `email`, and `profile`. It does not request Gmail, Drive, or admin scopes. A Drive tool uses a separate OAuth client and an offline refresh token for one Google account.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project, or pick one you already use for this deployment.
2. Go to **Google Auth Platform** → **Audience** (older consoles call this **APIs & Services** → **OAuth consent screen**).
3. Choose **External**. While the app is in **Testing**, only accounts you list as test users can sign in. Add your own Google account. Add anyone you want to share an agent with, or publish the app later.
4. Create a client: **Google Auth Platform** → **Clients** → **Create client** → **Web application**.
5. Authorized JavaScript origins:
   - `http://localhost:5173`
   - `https://<worker-name>.<subdomain>.workers.dev` after the first deploy
6. Authorized redirect URIs, exactly:
   - `http://localhost:5173/auth/callback`
   - `https://<worker-name>.<subdomain>.workers.dev/auth/callback`
7. Copy the client id and client secret.

Locally:

```bash
cp .dev.vars.example .dev.vars
openssl rand -base64 32
```

Put the random string in `SESSION_SECRET`. Put the Google client id and secret in the matching lines. Put your Google email in `ADMIN_EMAILS`. `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` turn those providers on. Leave a line empty to keep that provider off. A PG tool names a Hyperdrive binding or a Worker secret that starts with `POSTGRES_`. Hyperdrive holds the origin URL. A secret of that name can hold `postgres://…` instead. An API tool names secrets that start with `HTTP_`. A code tool names secrets that start with `TOOL_`. An MCP server names a secret that starts with `MCP_` when the server asks for a bearer token. When the server asks for OAuth, Connect opens that server's sign-in. The refresh token is encrypted with `SESSION_SECRET` and kept for that tool. A call uses the access token and refreshes it when it expires. A named bearer secret is used instead of that sign-in. A Dropbox tool names an app key, an app secret, and a refresh token. Each name starts with `DROPBOX_`. A new Dropbox tool uses `DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, and `DROPBOX_REFRESH_TOKEN`. A Google Drive tool names a client id, a client secret, and a refresh token. Each name starts with `DRIVE_`. A new Google Drive tool uses `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET`, and `DRIVE_REFRESH_TOKEN`. A Trello tool names an API key and a token. Each name starts with `TRELLO_`. A HubSpot tool names an access token and a client token. Each name starts with `HUBSPOT_`. A new Trello tool uses `TRELLO_API_KEY` and `TRELLO_TOKEN`. Add each of those names to `secrets.required` in `wrangler.jsonc`. Wrangler leaves a `.dev.vars` entry off the local Worker when the name is not listed there. `.dev.vars` is gitignored.

The INTx logo opens the home page. The home page shows the `/mcp` address external agents use. The header shows **Agents**, **Apps**, **Tools**, **Activities**, and **Settings** when this person can open them. On a small screen those names are in the sidebar, the account name is there too, and Sign out is the icon in the header. A group chooses those sections. Someone in no group sees no section. An admin sees every section. Agents, Apps, and Tools list each item in the sidebar by when it was created, oldest first. A filter above the list matches the name. Preferred items sit between the filter and the rest of the list, outside every folder. Settings on an agent, an app, or a tool can mark it preferred or put it in a named folder (pick an existing one or create a new name). Preferred and folder are alternatives. Named folders come next, then the remaining items. Tools still group those remaining items under a parent for each type that has at least one tool: Code, APIs, Postgres, MCPs, Dropbox, Trello, HubSpot, Google Drive, and Bridges. A built-in app cannot be preferred or foldered; it follows the created items, by name. An agent shows an icon at the right of its name for each trigger that is on: Schedule, API, Webhook, and MCP. **Apps** is a React page at `/apps`. The model writes it from the chat. It is compiled and shown in a sandboxed frame. Checkboxes in the sidebar choose which enabled tools and which open agents the page may call. Until a tool choice is saved, the page calls no tools. A new app includes no agents. Until an agent choice is saved, the page calls no agents. **Agents** is the chat at `/agents`. For an agent you own, the right sidebar has Settings, Tools, Agents, Triggers, and Database when Editing is open for Agents. Type `@` in an agent chat to name an app you can open. The reply can show that page in the thread. **Tools** lists code tools, API tools, PG tools, MCP servers, Dropbox, Google Drive, Trello. **New tool** offers New Code Tool, New API Tool, New PG Tool, New MCP Tool, New Dropbox Tool, New Google Drive Tool, and New Trello Tool. The id is generated and is not shown. A code tool has Build, Test, Triggers, and Settings. An API tool, a PG tool, an MCP server, a Dropbox tool, a Google Drive tool, and a Trello tool have Build, Test, Triggers, and Settings. Settings names Worker secrets, enables the tool, and deletes it. Triggers sets the schedule, the API token, the webhook, and MCP. INTx Agents and INTx Store are private channels hidden from Tools. INTx Store is for apps only and is always available there. A code tool runs in a separate Worker. It receives the arguments and the named secret values, and it can call fetch for an http or https URL. **Settings** includes the JSON each app has stored with INTx Store. **Activities** is at `/activities`. It lists every agent that has a run, for anyone who can open the section. Owner and launcher narrow that list. Selecting an agent shows its runs, and the right sidebar shows that agent. Selecting a run shows it, including how long it ran, the tools it called, and how many times the model was called. The Turns panel selects a model turn and shows that turn's reasoning, text or final reply, and each tool call with its input and output. The run output and a turn reply render as the widget, with Raw to show the JSON. Selecting that run again shows the agent. **Settings** sets the accent, the groups, the invitations, the people who have signed in, guest access, the models each provider offers, the app/tools model, and the prompt and model a new agent starts with. Until that model is saved, a new agent starts on the app/tools model. Leave the Cloudflare list empty to offer `AI_MODEL` from Wrangler config. Each agent chooses its own model, which enabled tools it can call, and whether its reply is one JSON object.

```bash
npm run dev
```

Open http://localhost:5173 and sign in. Open **Agents**, click **New agent**, write the instructions in the modal, create it, select it, and send a message. Settings, tools, and triggers are in the right sidebar. Open **Apps**, click **New app**, and describe the page in the chat. Uncheck a tool or an agent in the sidebar to leave it out of that page. Public, in Settings, publishes the page at `/pub/` and an id that is not the app id. Anyone with the link can open it without signing in. Turning Public off removes that id. A folder under `src/apps` is listed there too. An admin opens it and sets its tools and agents in the sidebar. Someone else sees the page with no sidebar.

## Chrome extension

`src/extension` is a Chrome side panel that runs this same client. Build it and load `dist/extension` as an unpacked extension:

```bash
npm run build:extension
```

In the extension options, set this deployment's address: `http://localhost:5173` while developing, or the `*.workers.dev` host after deploy. The panel asks for permission to use that address. Sign-in opens the deployment in a tab. The panel reads that session and sends it with each API request.

The client knows when it is in the panel. The app path is the panel's hash, so a section change stays on the extension page. An empty hash opens Agents. The header hides the account name and sign-out, and **Open** shows the current page on the deployment. Sign-out stays there. The welcome illustration is hidden. An app page loads its runtime from the deployment address.

## Mac companion

`src/macos` is a menu-bar app for macOS 13+. It stays idle until you press **Control-Option-Space** (or **Listen** in the menu). It transcribes speech on the Mac, reads the focused selection when Accessibility is allowed, and posts one chat message to the desk agent you choose. A long selection or screen transcript is a document chip on that message. The desk agent decides what to do, including calling other agents it may use. The menu bar shows when it is listening or when that turn is still running.

**Capture region, then listen** uses the system region picker, reads text on device with Vision, then listens. Screen Recording is asked only for that path.

Sign-in opens the deployment in an auth session window. `/auth/login` accepts an `intx://` (or loopback) `redirect_uri` and `state`, then returns the session once to that address. The app stores the session in the Keychain and sends it as `x-intx-session`, the same header the extension uses. Google scopes stay `openid`, `email`, and `profile`.

Build requires the Swift toolchain:

```bash
npm run build:macos
```

Open `dist/macos/INTx.app`. Set the deployment address in the menu, sign in, choose a desk agent, then use the hotkey.

## Layout

```
src/client/     React UI
  agents/       Agent list, chat, and settings
  activities/   Agent runs
  apps/         App pages
  tools/        Tool list, definition, and settings
  tables/       INTx Store records, shown in Settings
  settings/     Admin settings
  invite/       Invitation accept page
  shell/        App shell
  theme/        Accent and Mantine theme
  chat/         Chat panel and mentions
src/app-runtime/ React, Mantine, and ECharts for an app frame
src/extension/  Chrome side panel that runs the client
src/macos/      Native Mac menu-bar companion
src/worker/     Hono API, Google OAuth, agent, workflow
  auth/         Sign-in, session, companion handoff, admins
  access/       Groups, invitations, sections
  agents/       Agent object, turns, fork, private store
  chat/         Messages, prompt, steps
  llm/          Model calls
  tools/        Tool instances, code tools, and triggers
  mcp/          MCP server
  apps/         App pages
  activities/   Agent runs
  triggers/     Schedule, API, and MCP triggers
  settings/     System settings
src/tools/      Tool plugins, one folder each
src/apps/       Apps that ship with the deployment, one folder each
src/widgets/    Chat reply widgets and the app selection and select widgets, one folder each
migrations/     D1 SQL
```

Decisions for later changes are in [AGENTS.md](AGENTS.md). Notes in `internal/` are raw material, not the product.

## License

[MIT](LICENSE)
