# Google Drive secrets

A Google Drive tool names three Worker secrets. A new tool uses these names:

- `DRIVE_CLIENT_ID` holds the OAuth client id.
- `DRIVE_CLIENT_SECRET` holds the OAuth client secret.
- `DRIVE_REFRESH_TOKEN` holds the refresh token.

The values stay on the Worker. They stay out of git, D1, Settings, and the model.

This client is separate from `GOOGLE_CLIENT_ID`. Sign-in stays on `openid`, `email`, and `profile`.

## 1. Enable the Drive API

1. Open [Google Cloud Console](https://console.cloud.google.com/) and pick a project. A different project from sign-in keeps the sign-in consent screen on identity scopes.
2. Open **APIs & Services** → **Library**.
3. Enable **Google Drive API**.

## 2. Create the OAuth client

1. Open **Google Auth Platform** → **Audience**.
2. When this Cloud project belongs to a Google Workspace organization, choose **Internal**. People in that organization can grant the app. The refresh token keeps working, and the Drive scope does not go through Google's public verification. A Workspace admin can still block the app.
3. When this Cloud project belongs to a consumer Google account, choose **External**. While the app is in **Testing**, add the Google account whose files the tool should use as a test user. That refresh token expires after 7 days.
4. Open **Google Auth Platform** → **Clients** → **Create client**.
5. Choose **Desktop app**. Name it and create it.
6. Copy the client id and the client secret.

`DRIVE_CLIENT_ID` is the client id. `DRIVE_CLIENT_SECRET` is the client secret.

The account that allows the app in the next step has to match that audience. For **Internal**, use an account in the same Workspace organization.

## 3. Get the refresh token

Sign in to the browser as the Google account whose files the tool should use. Open this address, with the client id in place of `CLIENT_ID`:

```text
https://accounts.google.com/o/oauth2/v2/auth?client_id=CLIENT_ID&redirect_uri=http://127.0.0.1:8080&response_type=code&scope=https://www.googleapis.com/auth/drive&access_type=offline&prompt=consent
```

`access_type=offline` and `prompt=consent` are what make Google return a refresh token. Allow the app. The browser tries to open `http://127.0.0.1:8080` and the page does not load. That is expected. Nothing should be listening on that port. Copy the `code` parameter from the address bar and exchange it at once. The code works once and expires quickly.

Use the same redirect URI in the exchange. If you change the port, change it in both places.

```bash
curl https://oauth2.googleapis.com/token \
  -d code=AUTHORIZATION_CODE \
  -d grant_type=authorization_code \
  -d client_id=CLIENT_ID \
  -d client_secret=CLIENT_SECRET \
  -d redirect_uri=http://127.0.0.1:8080
```

The `refresh_token` field in the JSON is `DRIVE_REFRESH_TOKEN`. Leave `access_token` off the Worker. It expires. The tool asks Google for a new one from the refresh token.

The scope on that grant is `https://www.googleapis.com/auth/drive`. A later scope needs a new authorization and a new refresh token.

## 4. Put the values on the Worker

Add the three names to `secrets.required` in the local `wrangler.jsonc`.

For local development, put the values in `.dev.vars`. That file is gitignored.

```text
DRIVE_CLIENT_ID=
DRIVE_CLIENT_SECRET=
DRIVE_REFRESH_TOKEN=
```

For a deployed Worker:

```bash
npx wrangler secret put DRIVE_CLIENT_ID
npx wrangler secret put DRIVE_CLIENT_SECRET
npx wrangler secret put DRIVE_REFRESH_TOKEN
```

**New Google Drive Tool** uses those three names. Turn the tool on after the secrets are set.

Another name still starts with `DRIVE_`. Add that name to `secrets.required` and enter it in the tool's Settings.
