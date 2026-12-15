# Gmail secrets

Shared Google Connect setup: [../GOOGLE-OAUTH.md](../GOOGLE-OAUTH.md).

A Gmail tool names two Worker secrets. A new tool uses these names:

- `GMAIL_CLIENT_ID` holds the OAuth client id.
- `GMAIL_CLIENT_SECRET` holds the OAuth client secret.

The values stay on the Worker. They stay out of git, D1, Settings, and the model. Refresh tokens are stored encrypted per connected account. They are not Worker secrets.

This client is separate from `GOOGLE_CLIENT_ID`. Sign-in stays on `openid`, `email`, and `profile`. Leave **Use this client for an AI-powered agent** off. That flag is for Google's Gmail MCP server, not this tool.

## 1. Enable the Gmail API

1. Open [Google Cloud Console](https://console.cloud.google.com/) and pick a project.
2. Open **APIs & Services** → **Library**.
3. Enable **Gmail API**.

## 2. Create the OAuth client

1. Open **Google Auth Platform** → **Audience**.
2. When this Cloud project belongs to a Google Workspace organization, choose **Internal**. People in that organization can grant the app. A Workspace admin can still block the app.
3. When this Cloud project belongs to a consumer Google account, choose **External**. While the app is in **Testing**, add each Google account as a test user. Those refresh tokens expire after 7 days.
4. Open **Google Auth Platform** → **Clients** → **Create client**.
5. Choose **Web application**. Name it.
6. Add this deployment's redirect URI: `https://<your-host>/oauth/gmail/callback`. For local sign-in, also add `http://127.0.0.1:8787/oauth/gmail/callback` when Wrangler serves that origin.
7. Copy the client id and the client secret.

`GMAIL_CLIENT_ID` is the client id. `GMAIL_CLIENT_SECRET` is the client secret.

## 3. Scopes

The tool requests scopes when a person presses Connect:

- Search and read: `https://www.googleapis.com/auth/gmail.readonly`
- Drafts, when Drafts is on: also `https://www.googleapis.com/auth/gmail.compose`

Add those scopes on **Google Auth Platform** → **Data Access**. Turning Drafts on later needs a new Connect so Google grants the compose scope.

Gmail scopes are sensitive. An **Internal** audience avoids Google's public verification for a Workspace organization.

## 4. Put the secrets on the Worker

Local `.dev.vars`, and add the names to `secrets.required` in the local `wrangler.jsonc`:

```text
GMAIL_CLIENT_ID=
GMAIL_CLIENT_SECRET=
```

Production:

```text
npx wrangler secret put GMAIL_CLIENT_ID
npx wrangler secret put GMAIL_CLIENT_SECRET
```

Another name still starts with `GMAIL_`. Add that name to `secrets.required` and enter it in the tool's Settings.

**Account** in Settings is Personal or Shared. Personal stores one grant per person. Shared stores one grant for the tool, and only someone who can edit Tools can connect it.
