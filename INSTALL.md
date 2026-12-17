# Install

Deploy INTx to your own Cloudflare account, then attach a Google OAuth client so people can sign in.

1. Use a [Cloudflare](https://dash.cloudflare.com/) account. The Workers Free plan is enough to start. Workers AI is included with a daily neuron allowance. Code tools and response transforms need [Worker Loaders](https://developers.cloudflare.com/workers/runtime-apis/bindings/worker-loader/) (`worker_loaders` in `wrangler.jsonc`), which require Workers Paid. Without that binding, Tools hides Code and the transform panel.
2. Install Node.js 22 or newer. From this directory:

```bash
npm install
npx wrangler login
```

`npm install` copies `wrangler.jsonc.example` to `wrangler.jsonc` when that file is missing. `wrangler.jsonc` stays on your machine. The example runs a cron every minute so a tool schedule can fire. Copy that `triggers` block into an existing `wrangler.jsonc`.

3. If `npx wrangler whoami` lists more than one account, set `account_id` in `wrangler.jsonc` to the account that should own the Worker.
4. Create the database and copy the printed `database_id` into `wrangler.jsonc` under `d1_databases[0].database_id`:

```bash
npx wrangler d1 create intx
npm run db:migrate:remote
```

Optional tool response cache: create a KV namespace in the dashboard or with Wrangler, then add a `kv_namespaces` entry with binding `TOOL_CACHE` in `wrangler.jsonc`, matching `wrangler.jsonc.example`. Caching stays off until a tool turns it on in Settings. Without that binding, cache settings have no effect.

5. Create a Google OAuth client. In [Google Cloud Console](https://console.cloud.google.com/), open **Google Auth Platform** → **Audience** (older consoles call this **APIs & Services** → **OAuth consent screen**). Choose **External**. While the app is in **Testing**, only accounts you list as test users can sign in. Add your own Google account. Add anyone you want to share an agent with, or publish the app later. Create a client: **Google Auth Platform** → **Clients** → **Create client** → **Web application**. Copy the client id and client secret. Login scopes stay `openid`, `email`, and `profile`. Add the Worker origin and redirect URI after the first deploy, once the host is known.
6. Deploy:

```bash
npm run deploy
```

That builds the app and runs `wrangler deploy`. The command prints the `*.workers.dev` host.

7. Finish Google. Add these exactly, using the host from the deploy output:
   - Authorized JavaScript origin: `https://<worker-name>.<subdomain>.workers.dev`
   - Authorized redirect URI: `https://<worker-name>.<subdomain>.workers.dev/auth/callback`
8. Put the secrets on the Worker. Each command deploys a new version. Paste the value when prompted. Do not pass it as a shell argument.

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET
npx wrangler secret put ADMIN_EMAILS
```

Generate `SESSION_SECRET` with `openssl rand -base64 32`. `ADMIN_EMAILS` is a comma-separated list of Google account emails, such as `you@example.com,other@example.com`. Those accounts can open **Settings** and change system settings. Everyone else can still use their own agent when an admin has added their email. The home page offers Google sign-in. Optional branding vars in the same `vars` block: `ACCENT_COLOR`, `LIVE_DICTATION`, `COMPANY_NAME`, and `COMPANY_LOGO`. Optional `AGENT_TURN_CONCURRENCY` caps how many top-level agent turns run at once; leave it empty or `0` for no cap. An existing `wrangler.jsonc` should pick up the `AGENT_TURN_GATE` durable object binding and its migration from `wrangler.jsonc.example`, then run `npm run db:migrate:remote` (or local) so the `runs` table accepts queued turns. To send mail from a Send Email bridge, configure the sender domain in Email Routing and set `EMAIL_FROM` to an address on that domain. The example config includes a `send_email` binding named `EMAIL`. On the Workers Free plan, each recipient must be a verified destination address: add the mailbox under Email Routing destination addresses and confirm the link Cloudflare sends. Workers Paid can send to any recipient. 3,000 emails a month are included, then $0.35 per 1,000. Mail to a verified destination address stays free on either plan.

9. Workers AI needs no key. To turn on OpenAI, Anthropic, Google, OpenRouter, DeepSeek, Moonshot, or xAI:

```bash
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put GOOGLE_API_KEY
npx wrangler secret put OPENROUTER_API_KEY
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler secret put MOONSHOT_API_KEY
npx wrangler secret put XAI_API_KEY
```

Leave a provider unset to keep it off. A provider added in Models names its own Worker secret, starting with `LLM_`. Set that name with `npx wrangler secret put`. An existing database needs `npm run db:migrate:remote` (or local) before Models can save that provider. A PG tool names a Hyperdrive binding or a Worker secret that starts with `POSTGRES_`. An API tool names secrets that start with `HTTP_`. A code tool names secrets that start with `TOOL_`. A Browser tool needs a `browser` binding named `BROWSER` in `wrangler.jsonc`. An Artifacts tool needs an `artifacts` binding named `ARTIFACTS`. Omit it and Tools hides New Artifacts. The example config includes both. An MCP server names a secret that starts with `MCP_` when the server asks for a bearer token. When the server asks for OAuth, Connect opens that server's sign-in. The refresh token is encrypted with `SESSION_SECRET` and kept for that tool. A Dropbox tool names an app key, an app secret, and a refresh token. Each name starts with `DROPBOX_`. A Google Drive, Sheets, or Docs tool names a client id and a client secret. Each name starts with `DRIVE_`, `SHEETS_`, or `DOCS_`. Connect stores the refresh token, encrypted with `SESSION_SECRET`. Account starts as Shared. Access starts as Full. A shared Full account can also name an optional refresh token until someone connects. Picker uses Google Picker and `https://www.googleapis.com/auth/drive.file` instead of the whole account. It needs the Google Picker API, a referrer-restricted browser API key (`DRIVE_PICKER_API_KEY`, `SHEETS_PICKER_API_KEY`, or `DOCS_PICKER_API_KEY`), and the Cloud project number on the tool. Picker does not use the Worker refresh token. See `src/tools/GOOGLE-OAUTH.md`. A Gmail tool names a client id and a client secret. Each name starts with `GMAIL_`. Connect stores that person's refresh token, encrypted with `SESSION_SECRET`. An MCP server can use one shared connection or one connection per person. A Trello tool names an API key and a token. Each name starts with `TRELLO_`. A HubSpot tool names an access token and a client token. Each name starts with `HUBSPOT_`. Add each of those names to `secrets.required` in `wrangler.jsonc` before you set it.

Open the printed `*.workers.dev` URL and sign in with a Google account listed as a test user.
