# Google Drive secrets

Shared Google Connect setup: [../GOOGLE-OAUTH.md](../GOOGLE-OAUTH.md).

A Google Drive tool names two Worker secrets. A new tool uses these names:

- `DRIVE_CLIENT_ID` holds the OAuth client id.
- `DRIVE_CLIENT_SECRET` holds the OAuth client secret.

Connect stores the refresh token in D1, encrypted with `SESSION_SECRET`. It is not a Worker secret.

Account starts as Shared. Someone who can edit Tools connects that one Drive. Until then, a shared account can name an optional Worker secret such as `DRIVE_REFRESH_TOKEN`. A new tool leaves that name empty. Personal lets each person connect their own Drive and does not use that secret.

The values stay on the Worker. They stay out of git, Settings, and the model. This client is separate from `GOOGLE_CLIENT_ID`. Sign-in stays on `openid`, `email`, and `profile`.

## 1. Enable the Drive API

1. Open [Google Cloud Console](https://console.cloud.google.com/) and pick a project. A different project from sign-in keeps the sign-in consent screen on identity scopes.
2. Open **APIs & Services** → **Library**.
3. Enable **Google Drive API**. For Picker, also enable **Google Picker API** and create a browser API key restricted by HTTP referrer. The steps are in [../GOOGLE-OAUTH.md](../GOOGLE-OAUTH.md).

## 2. Create the OAuth client for Connect

1. Open **Google Auth Platform** → **Audience**.
2. When this Cloud project belongs to a Google Workspace organization, choose **Internal**. People in that organization can grant the app. The refresh token keeps working (it is not limited to the Testing 7-day window), and the Drive scope does not go through Google's public verification. A Workspace admin can still block the app.
3. When this Cloud project belongs to a consumer Google account, choose **External**. While the app is in **Testing**, add each Google account as a test user. Those refresh tokens expire after 7 days.
4. Open **Google Auth Platform** → **Clients** → **Create client**.
5. Choose **Web application**. Name it.
6. Add this deployment's redirect URI: `https://<your-host>/oauth/google/callback`. For `npm run dev`, also add `http://localhost:5173/oauth/google/callback`. The redirect must match the origin opened in the browser. `localhost` and `127.0.0.1` are different.
7. Copy the client id and the client secret.

`DRIVE_CLIENT_ID` is the client id. `DRIVE_CLIENT_SECRET` is the client secret.

A Desktop client cannot use that https callback. Keep a Desktop client only when it still backs the optional Worker refresh token below.

Refresh-token lifetime follows the Audience setting **when the token was minted**, not the setting afterward:

- Mint while **Internal**, then switch Audience to **External** later: the saved refresh token stays valid. That switch alone does not revoke it.
- Mint while **External** and **Testing**, then switch to **Internal**: the Testing grant still expires after 7 days. Switching does not extend it. Connect again while Audience is **Internal**, with a Workspace account.
- A token can still stop working if the user revokes access, an admin blocks the app, the token sits unused for about six months, or the OAuth client or client secret is deleted or rotated.

## 3. Connect

Put the client id and client secret on the Worker. Add the names to `secrets.required` in the local `wrangler.jsonc`.

For local development, put the values in `.dev.vars`. That file is gitignored.

```text
DRIVE_CLIENT_ID=
DRIVE_CLIENT_SECRET=
```

For a deployed Worker:

```bash
npx wrangler secret put DRIVE_CLIENT_ID
npx wrangler secret put DRIVE_CLIENT_SECRET
```

Open the tool and choose Connect. Full access uses `https://www.googleapis.com/auth/drive`. Picker uses `https://www.googleapis.com/auth/drive.file`. Shared is connected by someone who can edit Tools. Personal is connected by each person, from the tool, from an app that has it checked, or from an agent chat. Picker then uses Choose files. Name `DRIVE_PICKER_API_KEY` and the Cloud project number in Settings before that. Picker does not use the Worker refresh token below.

## 4. Optional Worker refresh token

A shared account can keep using a refresh token on the Worker until someone connects. Enter its name in the tool's Settings. The name starts with `DRIVE_`. Add that name to `secrets.required`.

Sign in to the browser as the Google account whose files the tool should use. This step uses a **Desktop app** client. Open this address, with the client id in place of `CLIENT_ID`:

```text
https://accounts.google.com/o/oauth2/v2/auth?client_id=CLIENT_ID&redirect_uri=http://127.0.0.1:8080&response_type=code&scope=https://www.googleapis.com/auth/drive&access_type=offline&prompt=consent
```

`access_type=offline` and `prompt=consent` are what make Google return a refresh token. Allow the app. The browser tries to open `http://127.0.0.1:8080` and the page does not load. That is expected. Nothing should be listening on that port. Copy the `code` parameter from the address bar and exchange it at once. The code works once and expires quickly.

```bash
curl https://oauth2.googleapis.com/token \
  -d code=AUTHORIZATION_CODE \
  -d grant_type=authorization_code \
  -d client_id=CLIENT_ID \
  -d client_secret=CLIENT_SECRET \
  -d redirect_uri=http://127.0.0.1:8080
```

The `refresh_token` field in the JSON is the Worker secret. Leave `access_token` off the Worker. It expires. The tool asks Google for a new one from the refresh token.

Connecting later stores a grant and the tool uses that grant instead of this secret. Personal accounts ignore this secret.
