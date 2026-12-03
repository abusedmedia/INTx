# Google Sheets secrets

A Google Sheets tool names three Worker secrets. A new tool uses these names:

- `SHEETS_CLIENT_ID` holds the OAuth client id.
- `SHEETS_CLIENT_SECRET` holds the OAuth client secret.
- `SHEETS_REFRESH_TOKEN` holds the refresh token.

The values stay on the Worker. They stay out of git, D1, Settings, and the model.

This client is separate from `GOOGLE_CLIENT_ID`. Sign-in stays on `openid`, `email`, and `profile`. It can be the same Desktop OAuth client as Drive when that client is allowed both scopes. The secret names still start with `SHEETS_`.

## 1. Enable the Sheets API

1. Open [Google Cloud Console](https://console.cloud.google.com/) and pick a project.
2. Open **APIs & Services** → **Library**.
3. Enable **Google Sheets API**.

## 2. Create the OAuth client

1. Open **Google Auth Platform** → **Audience**.
2. When this Cloud project belongs to a Google Workspace organization, choose **Internal**. People in that organization can grant the app. The refresh token keeps working (it is not limited to the Testing 7-day window), and the Sheets scope does not go through Google's public verification. A Workspace admin can still block the app. Use an account in that organization when you mint the token.
3. When this Cloud project belongs to a consumer Google account, choose **External**. While the app is in **Testing**, add the Google account whose spreadsheets the tool should use as a test user. That refresh token expires after 7 days.
4. Open **Google Auth Platform** → **Clients** → **Create client**.
5. Choose **Desktop app**. Name it and create it.
6. Copy the client id and the client secret.

`SHEETS_CLIENT_ID` is the client id. `SHEETS_CLIENT_SECRET` is the client secret.

The account that allows the app in the next step has to match that audience. For **Internal**, use an account in the same Workspace organization.

Refresh-token lifetime follows the Audience setting **when the token was minted**, not the setting afterward:

- Mint while **Internal**, then switch Audience to **External** later: the saved refresh token stays valid. That switch alone does not revoke it.
- Mint while **External** and **Testing**, then switch to **Internal**: the Testing grant still expires after 7 days. Switching does not extend it. Mint a new token while Audience is **Internal**, with a Workspace account, and replace `SHEETS_REFRESH_TOKEN`.
- A token can still stop working if the user revokes access, an admin blocks the app, the token sits unused for about six months, or the OAuth client or client secret is deleted or rotated.

## 3. Get the refresh token

Sign in to the browser as the Google account whose spreadsheets the tool should use.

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

The `refresh_token` field in the JSON is `SHEETS_REFRESH_TOKEN`. Leave `access_token` off the Worker.

Turning Write on later needs a new authorization with the spreadsheets scope and a new refresh token.

## 4. Put the values on the Worker

Add the three names to `secrets.required` in the local `wrangler.jsonc`.

For local development, put the values in `.dev.vars`. That file is gitignored.

```text
SHEETS_CLIENT_ID=
SHEETS_CLIENT_SECRET=
SHEETS_REFRESH_TOKEN=
```

For a deployed Worker:

```bash
npx wrangler secret put SHEETS_CLIENT_ID
npx wrangler secret put SHEETS_CLIENT_SECRET
npx wrangler secret put SHEETS_REFRESH_TOKEN
```

**New Google Sheets Tool** uses those three names. Write starts **off**. Turn Write on in Settings when the refresh token has the spreadsheets scope. Turn the tool on after the secrets are set.

Another name still starts with `SHEETS_`. Add that name to `secrets.required` and enter it in the tool's Settings.
