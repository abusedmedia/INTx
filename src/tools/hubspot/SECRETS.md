# HubSpot secrets

A HubSpot tool names two Worker secrets. A new tool uses these names:

- `HUBSPOT_ACCESS_TOKEN` holds the private app access token.
- `HUBSPOT_CLIENT_TOKEN` holds the client secret from that app's Auth tab.

The values stay on the Worker. They stay out of git, D1, Settings, and the model. API calls use the access token as a Bearer token. The client token is required on the tool and is not sent on those calls.

## 1. Create a private app

1. Sign in to HubSpot as a super admin.
2. Open **Development** → **Legacy apps**, or the account's private apps page.
3. Choose **Create a private app**.
4. Name the app. On **Scopes**, grant the CRM scopes this tool needs: contacts, companies, and deals (read and write as required).
5. Create the app.

## 2. Copy the access token

Open the app → **Auth**. Choose **Show token**, then copy the access token. That value is `HUBSPOT_ACCESS_TOKEN`.

## 3. Copy the client token

On the same **Auth** tab, copy the **Client secret**. That value is `HUBSPOT_CLIENT_TOKEN`.

## 4. Put the values on the Worker

Add the two names to `secrets.required` in the local `wrangler.jsonc`.

For local development, put the values in `.dev.vars`. That file is gitignored.

```text
HUBSPOT_ACCESS_TOKEN=
HUBSPOT_CLIENT_TOKEN=
```

For a deployed Worker:

```bash
npx wrangler secret put HUBSPOT_ACCESS_TOKEN
npx wrangler secret put HUBSPOT_CLIENT_TOKEN
```

**New HubSpot Tool** uses those two names. Turn the tool on after the secrets are set.

Another name still starts with `HUBSPOT_`. Add that name to `secrets.required` and enter it in the tool's Settings.
