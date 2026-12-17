# Google Sheets secrets

Shared Google Connect setup: [../GOOGLE-OAUTH.md](../GOOGLE-OAUTH.md).

A Google Sheets tool names two Worker secrets. A new tool uses these names:

- `SHEETS_CLIENT_ID` holds the OAuth client id.
- `SHEETS_CLIENT_SECRET` holds the OAuth client secret.

Connect stores the refresh token in D1, encrypted with `SESSION_SECRET`. It is not a Worker secret.

Account starts as Shared. Someone who can edit Tools connects that one account. Until then, a shared account can name an optional Worker secret such as `SHEETS_REFRESH_TOKEN`. A new tool leaves that name empty. Personal lets each person connect their own account and does not use that secret.

The values stay on the Worker. They stay out of git, Settings, and the model. This client is separate from `GOOGLE_CLIENT_ID`. Sign-in stays on `openid`, `email`, and `profile`. It can be the same Web OAuth client as Drive when that client is allowed the Sheets scopes and the same redirect URI. The secret names still start with `SHEETS_`.

## 1. Enable the Sheets API

1. Open [Google Cloud Console](https://console.cloud.google.com/) and pick a project.
2. Open **APIs & Services** → **Library**.
3. Enable **Google Sheets API**. For Picker, also enable **Google Picker API** and **Google Drive API**, and create a browser API key. The steps are in [../GOOGLE-OAUTH.md](../GOOGLE-OAUTH.md). Name the key `SHEETS_PICKER_API_KEY` and enter the Cloud project number when Access is Picker.

## 2. Create the OAuth client for Connect

1. Open **Google Auth Platform** → **Audience**.
2. When this Cloud project belongs to a Google Workspace organization, choose **Internal**. People in that organization can grant the app. The refresh token keeps working (it is not limited to the Testing 7-day window), and the Sheets scope does not go through Google's public verification. A Workspace admin can still block the app.
3. When this Cloud project belongs to a consumer Google account, choose **External**. While the app is in **Testing**, add each Google account as a test user. Those refresh tokens expire after 7 days.
4. Open **Google Auth Platform** → **Clients** → **Create client**.
5. Choose **Web application**. Name it.
6. Add this deployment's redirect URI: `https://<your-host>/oauth/google/callback`. For `npm run dev`, also add `http://localhost:5173/oauth/google/callback`. The redirect must match the origin opened in the browser. `localhost` and `127.0.0.1` are different.
7. Copy the client id and the client secret.

`SHEETS_CLIENT_ID` is the client id. `SHEETS_CLIENT_SECRET` is the client secret.

A Desktop client cannot use that https callback. Keep a Desktop client only when it still backs the optional Worker refresh token below.

Refresh-token lifetime follows the Audience setting **when the token was minted**, not the setting afterward:

- Mint while **Internal**, then switch Audience to **External** later: the saved refresh token stays valid. That switch alone does not revoke it.
- Mint while **External** and **Testing**, then switch to **Internal**: the Testing grant still expires after 7 days. Switching does not extend it. Connect again while Audience is **Internal**, with a Workspace account.
- A token can still stop working if the user revokes access, an admin blocks the app, the token sits unused for about six months, or the OAuth client or client secret is deleted or rotated.

## 3. Connect

Put the client id and client secret on the Worker. Add the names to `secrets.required` in the local `wrangler.jsonc`.

For local development, put the values in `.dev.vars`. That file is gitignored.

```text
SHEETS_CLIENT_ID=
SHEETS_CLIENT_SECRET=
```

For a deployed Worker:

```bash
npx wrangler secret put SHEETS_CLIENT_ID
npx wrangler secret put SHEETS_CLIENT_SECRET
```

Open the tool and choose Connect. Write starts **off**. Full access asks for `https://www.googleapis.com/auth/spreadsheets.readonly`. Turn Write on and connect again so Google grants `https://www.googleapis.com/auth/spreadsheets`. A grant that already has the write scope still covers reads. Picker also asks for `https://www.googleapis.com/auth/drive.file` and then Choose files. Picker does not use the Worker refresh token. Shared is connected by someone who can edit Tools. Personal is connected by each person.

## 4. Optional Worker refresh token

A shared account can keep using a refresh token on the Worker until someone connects. Enter its name in the tool's Settings. The name starts with `SHEETS_`. Add that name to `secrets.required`.

Sign in to the browser as the Google account whose spreadsheets the tool should use. This step uses a **Desktop app** client.

**Read only** (Write off in tool Settings):

```text
https://accounts.google.com/o/oauth2/v2/auth?client_id=CLIENT_ID&redirect_uri=http://127.0.0.1:8080&response_type=code&scope=https://www.googleapis.com/auth/spreadsheets.readonly&access_type=offline&prompt=consent
```

**Read and write** (Write on in tool Settings):

```text
https://accounts.google.com/o/oauth2/v2/auth?client_id=CLIENT_ID&redirect_uri=http://127.0.0.1:8080&response_type=code&scope=https://www.googleapis.com/auth/spreadsheets&access_type=offline&prompt=consent
```

`access_type=offline` and `prompt=consent` make Google return a refresh token. Allow the app. The browser tries to open `http://127.0.0.1:8080` and the page does not load. That is expected. Copy the `code` parameter from the address bar and exchange it at once.

```bash
curl https://oauth2.googleapis.com/token \
  -d code=AUTHORIZATION_CODE \
  -d grant_type=authorization_code \
  -d client_id=CLIENT_ID \
  -d client_secret=CLIENT_SECRET \
  -d redirect_uri=http://127.0.0.1:8080
```

The `refresh_token` field in the JSON is the Worker secret. Leave `access_token` off the Worker. Turning Write on later needs a new authorization with the spreadsheets scope and a new refresh token. Connecting stores a grant and the tool uses that grant instead. Personal accounts ignore this secret.
