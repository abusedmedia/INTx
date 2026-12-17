# Google tools — OAuth and Connect

Gmail, Google Drive, Google Sheets, and Google Docs use **their own** OAuth clients. They are not `GOOGLE_CLIENT_ID` (INTx sign-in). Sign-in stays on `openid`, `email`, and `profile`.

Connect stores each refresh token in D1, encrypted with `SESSION_SECRET`. Connect does not use a Worker refresh-token secret unless you keep the optional legacy path below.

Per-tool detail: [gmail/SECRETS.md](gmail/SECRETS.md), [drive/SECRETS.md](drive/SECRETS.md), [sheets/SECRETS.md](sheets/SECRETS.md), [docs/SECRETS.md](docs/SECRETS.md).

## Web application vs Desktop

| Path | OAuth client type | Redirect |
| --- | --- | --- |
| **Connect** (Tools, apps, agent chat) | **Web application** | Gmail: `https://<host>/oauth/gmail/callback`. Drive, Sheets, Docs: `https://<host>/oauth/google/callback`. For `npm run dev`, also add `http://localhost:5173/oauth/...` with the same path. The origin must match what you open in the browser (`localhost` and `127.0.0.1` are different). |
| **Optional Worker refresh token** (shared account only, until someone Connects) | **Desktop app** | Loopback `http://127.0.0.1:8080` and manual `curl` — see section 4 in each tool's `SECRETS.md`. |

A Desktop client cannot register the https callback Connect needs. You can keep a Desktop client only for the optional Worker refresh token.

## Worker secret names and values

Each tool type has its **own secret names** on the Worker. A new instance points Settings at these defaults:

| Tool | Client id | Client secret |
| --- | --- | --- |
| Gmail | `GMAIL_CLIENT_ID` | `GMAIL_CLIENT_SECRET` |
| Drive | `DRIVE_CLIENT_ID` | `DRIVE_CLIENT_SECRET` |
| Sheets | `SHEETS_CLIENT_ID` | `SHEETS_CLIENT_SECRET` |
| Docs | `DOCS_CLIENT_ID` | `DOCS_CLIENT_SECRET` |

You do **not** need four different Google OAuth apps unless you want them. You may use **one** Web application client in Google Cloud and paste the **same** client id and secret into every pair you use, for example:

```text
DRIVE_CLIENT_ID=123....apps.googleusercontent.com
DRIVE_CLIENT_SECRET=GOCSPX-...
SHEETS_CLIENT_ID=123....apps.googleusercontent.com
SHEETS_CLIENT_SECRET=GOCSPX-...
DOCS_CLIENT_ID=123....apps.googleusercontent.com
DOCS_CLIENT_SECRET=GOCSPX-...
```

That one client must have the APIs you use enabled, the scopes users will grant at Connect, and **authorized redirect URIs** for `/oauth/google/callback` (and Gmail's `/oauth/gmail/callback` if Gmail uses the same or a different client).

Optional legacy refresh tokens use separate names such as `DRIVE_REFRESH_TOKEN`. A new tool leaves that field empty. Personal accounts ignore Worker refresh tokens.

Add every name you set to `secrets.required` in the local `wrangler.jsonc`. Put values in `.dev.vars` for local dev or `npx wrangler secret put` when deployed.

**Required for Connect:** `SESSION_SECRET` on the Worker (encrypts stored refresh tokens).

## After you create the Web application client

In **Google Cloud Console**:

1. **Enable APIs** (APIs & Services → Library) for each tool you use: Gmail API, Google Drive API, Google Sheets API, Google Docs API.
2. **Audience** (Google Auth Platform → Audience): **Internal** for Workspace, or **External** with test users while Testing (7-day refresh limit for test grants).
3. On the Web client, **authorized redirect URIs**:
   - `http://localhost:5173/oauth/google/callback` (local Drive/Sheets/Docs)
   - `https://<your-deployment-host>/oauth/google/callback`
   - Gmail uses `/oauth/gmail/callback` on the same hosts if that tool uses this or another Web client.
4. You do not add scopes on the client card for Connect; INTx sends scopes when the user clicks Connect. External apps may still need those scopes on the OAuth consent screen if Google prompts you.

On the **Worker**:

1. `SESSION_SECRET`
2. Client id and secret for each tool (six vars for Drive+Sheets+Docs, or fewer if you only run some tools)
3. Names listed in `secrets.required`

In **INTx**:

1. Create or open the tool instance; confirm Settings name the right secrets.
2. **Connect** on the Tools page (shared: someone who can edit Tools) or from an app / agent when Account is Personal.
3. For Sheets or Docs, turn **Write** on in Settings, then **Connect again** so Google grants write scope.
4. **Access** stays **Full** unless you want the narrower grant. **Picker** asks for `https://www.googleapis.com/auth/drive.file` (plus the Sheets or Docs scope when that tool uses it). Connect again after changing Access. Picker ignores the Worker refresh token. If Google still returns the full `https://www.googleapis.com/auth/drive` scope, remove the app under Google Account → Third-party access, then Connect again.

## Picker

Picker is optional on Drive, Sheets, and Docs. It does not replace Connect. Connect still stores the refresh token. **Choose files** then opens [Google Picker](https://developers.google.com/drive/picker/guides/overview) in the Tools page or agent chat, not inside an app frame.

1. Enable **Google Picker API** on the same Cloud project as the OAuth client.
2. Create an API key (APIs & Services → Credentials → API key). Restrict it by HTTP referrer to `http://localhost:5173/*` and `https://<your-host>/*`. Name that key on the tool as a Worker secret: `DRIVE_PICKER_API_KEY`, `SHEETS_PICKER_API_KEY`, or `DOCS_PICKER_API_KEY`. The same key value can be stored under each name you use. The browser receives the key when Choose files runs. The referrer restriction is what limits it.
3. Settings → **Project number** is the Cloud project number, not the OAuth client id. Picker needs it so the chosen files are granted to this app.
4. Choose files. Drive can choose files and folders. A folder is only a place to create files. It does not grant the files already inside it. Sheets accepts spreadsheets. Docs accepts documents. At most 64 chosen files per account.
5. Drive **Write** starts on for Full. Turn it off for a read-only Picker. `drive.file` itself can edit chosen files; the Write switch is what stops upload, update, delete, and new folders in INTx.

Chosen files stay in D1 with the grant. Disconnect removes them. Promotion and import do not copy them.

The refresh token is created on the first successful Connect. You do not mint it in the console or Wrangler for the Connect path.