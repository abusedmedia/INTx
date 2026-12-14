# Browser Run

A Browser tool uses the Worker `BROWSER` binding. It does not use a Worker secret or an API token.

Add this to `wrangler.jsonc` (and to each named environment that should open pages; a named environment does not inherit it):

```jsonc
"browser": {
  "binding": "BROWSER",
  "remote": true
}
```

`remote` uses Cloudflare's browser during local development. Without it, Wrangler uses Chrome on the machine running `wrangler dev`.

When the binding is missing, Tools hides New Browser and a create or call returns an error.

The tool opens one https URL (http only for localhost) and returns rendered HTML (`content`), Markdown (`markdown`), or elements for CSS selectors (`scrape`). Page-load JSON may set `timeout` and `waitUntil`. `networkidle0` or `networkidle2` waits for a page that fills in after load.
