# Dropbox secrets

A Dropbox tool names three Worker secrets. A new tool uses these names:

- `DROPBOX_APP_KEY` holds the app key.
- `DROPBOX_APP_SECRET` holds the app secret.
- `DROPBOX_REFRESH_TOKEN` holds the refresh token.

The values stay on the Worker. They stay out of git, D1, Settings, and the model.

## 1. Create the app

1. Open the [App Console](https://www.dropbox.com/developers/apps) and sign in.
2. Choose **Create app**.
3. Choose **Scoped access**.
4. Choose **Full Dropbox** so the tool can use the whole account. Choose **App folder** when the tool should stay inside that app's folder.
5. Name the app and create it.

## 2. Copy the app key and the app secret

On the app's **Settings** tab, copy **App key**. Choose **Show** next to **App secret** and copy that too.

`DROPBOX_APP_KEY` is the app key. `DROPBOX_APP_SECRET` is the app secret.

## 3. Turn on the scopes

Open **Permissions**. Check these scopes, stay on that tab, and choose **Submit** at the bottom of the page:

- `account_info.read`
- `files.metadata.read`
- `files.content.read`
- `files.content.write`
- `sharing.read`
- `sharing.write`

Do this before the next step. The refresh token keeps the scopes granted at authorization. Turning on a scope later needs a new authorization and a new refresh token. Public download links need `sharing.write` (and `sharing.read` when a link already exists).

## 4. Get the refresh token

Sign in to the browser as the Dropbox account whose files the tool should use. Open this address, with the app key in place of `APP_KEY`:

```text
https://www.dropbox.com/oauth2/authorize?client_id=APP_KEY&response_type=code&token_access_type=offline&scope=account_info.read%20files.metadata.read%20files.content.read%20files.content.write%20sharing.read%20sharing.write
```

`token_access_type=offline` is what makes Dropbox return a refresh token. Allow the app. Dropbox shows an authorization code on the page. Copy it and exchange it at once. The code works once and expires quickly.

```bash
curl https://api.dropboxapi.com/oauth2/token \
  -d code=AUTHORIZATION_CODE \
  -d grant_type=authorization_code \
  -d client_id=APP_KEY \
  -d client_secret=APP_SECRET
```

The `refresh_token` field in the JSON is `DROPBOX_REFRESH_TOKEN`. Leave `access_token` off the Worker. It expires. The tool asks Dropbox for a new one from the refresh token.

The **Generate** button on **Settings** returns a short-lived access token. That value is not the refresh token.

## 5. Put the values on the Worker

Add the three names to `secrets.required` in the local `wrangler.jsonc`.

For local development, put the values in `.dev.vars`. That file is gitignored.

```text
DROPBOX_APP_KEY=
DROPBOX_APP_SECRET=
DROPBOX_REFRESH_TOKEN=
```

For a deployed Worker:

```bash
npx wrangler secret put DROPBOX_APP_KEY
npx wrangler secret put DROPBOX_APP_SECRET
npx wrangler secret put DROPBOX_REFRESH_TOKEN
```

**New Dropbox Tool** uses those three names. Turn the tool on after the secrets are set.

Another name still starts with `DROPBOX_`. Add that name to `secrets.required` and enter it in the tool's Settings.
