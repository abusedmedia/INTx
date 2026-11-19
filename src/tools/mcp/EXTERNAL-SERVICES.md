# External MCP services tried

Working reference for MCP servers tested outside INTx (Cursor, Claude Desktop, or similar). It is not product spec. Add an entry when you try a new server, with the date you first tried it and short notes on what worked.

Do not put API keys or account tokens in this file.

## Index

| Service | Website | First tried | Last noted | In INTx? |
| --- | --- | --- | --- | --- |
| Tavily | [tavily.com](https://tavily.com) | 2026-11-13 | 2026-11-13 | MCP tool instance (optional) |
| Firecrawl | [firecrawl.dev](https://firecrawl.dev) | 2026-11-13 | 2026-11-13 | OAuth MCP (`Connect`); evaluation incomplete |

---

## Tavily

**First tried:** 2026-11-13  
**What it is:** Web search API; also offered as an MCP server.  
**Site:** [tavily.com](https://tavily.com)  
**Pricing (informal):** Free tier, then pay-as-you-go credits or a flat plan; generally affordable.

### MCP experience

The MCP server works well overall. It exposes several tools (names may vary slightly by server version).

| Tool | Tried | Result |
| --- | --- | --- |
| Search | Yes | Works as expected. |
| Extract | Yes | Works as expected. Very useful: turns a web page into markdown. |
| Crawl | Yes | Works as expected. |
| Research | Yes | Unreliable so far. Long-running; needs a different invocation or async pattern. Not used in production workflows yet. |

### Current use

Use Tavily mainly as a **search** and **extract** engine. Skip **research** until a satisfactory long-job pattern is found.

### Notes for INTx

- Fits the **New MCP Tool** path: HTTPS MCP URL plus an `MCP_` bearer secret when the server requires it.
- **Extract** is a strong complement to agent turns that need page content without bespoke scraping.
- **Research** may need agent-side handling (timeouts, polling, or a dedicated code tool) if we rely on it later.

---

## Firecrawl

**First tried:** 2026-11-13  
**What it is:** Web crawl, scrape, and search API; open-source stack plus a hosted commercial product. Remote MCP server (not a simple bearer-only hookup).  
**Site:** [firecrawl.dev](https://firecrawl.dev)  
**MCP (hosted):** `https://mcp.firecrawl.dev/v2/mcp-oauth` (OAuth; INTx **Connect** flow is the right path—see `oauth.test.ts` for this server).

### MCP experience

- **Auth:** No silent API-key-only path on the remote MCP endpoint; OAuth sign-in is required. INTx already supports that pattern for MCP tools.
- **Tool surface:** The server advertises **many** tools. Several purposes are unclear without reading Firecrawl docs; hard to pick a minimal set for “simple web search” vs crawl/scrape/extract variants.
- **Noise:** Listing every tool on an agent turn pollutes the model context (INTx already caps at 40 tools per server; Firecrawl still feels excessive for everyday search).
- **Outcome so far:** Not successful enough to rely on yet. Needs more time to map tools, test **web search**, and decide what to keep.

| Area | Tried | Result |
| --- | --- | --- |
| OAuth via INTx | Partially | Supported in product; full end-to-end workflow not finished in this evaluation. |
| Individual tools | Barely | Mostly inventorying the list; no stable “default search” chosen. |
| Web search | Not settled | Present on the server; not validated as the right tool for our use case. |

### Current use

None for production. Tavily covers search and extract for now. Revisit Firecrawl when there is time to test crawl/scrape paths and narrow the tool list.

### Notes for INTx

- Good regression target for **MCP OAuth** (resource metadata, scopes such as `firecrawl:global`).
- **Product idea (from this trial):** per MCP instance, let the owner **disable or hide specific remote tools** after connect, so only chosen tools are injected on agent turns and in Test. Reduces context noise without forking the server. Not spec yet—worth tracking if more MCP servers ship large tool catalogs.
- Until filtering exists, prefer servers with a small tool set (e.g. Tavily) or document an allowlist manually when wiring agents.

---

## Cross-cutting: large MCP tool catalogs

Some remote servers export far more tools than a single agent needs. INTx lists up to 40 per server on a turn; that is still a lot of names and schemas in context. Trials here (especially Firecrawl vs Tavily) suggest **selective exposure**—plug/unplug per tool name in MCP **Settings**—as a practical follow-up, not a requirement to adopt every advertised capability.

---

## Template for the next entry

Copy this block when you add another service.

```markdown
## <Name>

**First tried:** YYYY-MM-DD
**What it is:** …
**Site:** …
**Pricing (informal):** …

### MCP experience

…

### Current use

…

### Notes for INTx

…
```
