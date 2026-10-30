# Trello secrets

A Trello tool names two Worker secrets. A new tool uses these names:

- `TRELLO_API_KEY` holds the API key.
- `TRELLO_TOKEN` holds the member token.

The values stay on the Worker. They stay out of git, D1, Settings, and the model.

## 1. Open the Power-Up admin

This is not Personal Settings → **Applications**. That page only lists apps that already have access, and its **Trello Auth** tab has no way to create a key. **OAuth 2.0** on that page is a different login, and this tool does not use it.

1. Open the [Power-Up admin page](https://trello.com/power-ups/admin) and sign in. The same page is at [trello.com/apps/admin](https://trello.com/apps/admin).
2. On **Your Apps**, choose **New**. The **Create** button in the top bar starts a board, and the **OAuth 2.0** link in the sidebar is a different login.
3. Name the Power-Up. Pick the Workspace. If the form asks for an iframe connector URL, enter `https://example.com`. The tool never loads that page. The Power-Up only holds the API key.
4. Open the new Power-Up, then open **Trello Auth**. The **OAuth 2.0** section, with a Client ID and a callback URL, is a different login. Leave the callback URL empty.
5. Choose **Generate a new API key** when that Power-Up has no key yet.

## 2. Copy the API key

The API key on the Power-Up's **Trello Auth** tab is `TRELLO_API_KEY`. An app key shown under Personal Settings → **Applications** belongs to that other app. Leave it there.

## 3. Get the member token

Sign in to the browser as the Trello member whose boards the tool should use. Open this address, with the API key in place of `API_KEY`:

```text
https://trello.com/1/authorize?expiration=never&scope=read,write&response_type=token&key=API_KEY
```

`expiration=never` keeps the token until that member revokes it. `read,write` lets the tool list and change boards, lists, and cards. Choose **Allow**. Trello shows the token on the next page. That value is `TRELLO_TOKEN`.

The token grants access to that member's boards. It stays on the Worker. After **Allow**, the Power-Up appears on Personal Settings → **Applications**, on the **Trello Auth** tab. **Revoke** on that row removes the token. The page does not show the token again.

## 4. Put the values on the Worker

Add the two names to `secrets.required` in the local `wrangler.jsonc`.

For local development, put the values in `.dev.vars`. That file is gitignored.

```text
TRELLO_API_KEY=
TRELLO_TOKEN=
```

For a deployed Worker:

```bash
npx wrangler secret put TRELLO_API_KEY
npx wrangler secret put TRELLO_TOKEN
```

**New Trello Tool** uses those two names. Turn the tool on after the secrets are set.

Another name still starts with `TRELLO_`. Add that name to `secrets.required` and enter it in the tool's Settings.
