# External scanner parity

> **Historical note:** This document describes parity work in the superseded Phoenix application. For the current TypeScript routes and `2027-01` methodology, see [docs/architecture/web-routes.md](../architecture/web-routes.md) and [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md).

Purpose: isagentready.com scores well on the two public competitors (Cloudflare's isitagentready.com and Vercel's is-agentic.com) and our own scanner surfaces the same findings. Added 2026-08-25; the finding-by-finding table lives in `plans/external-scanner-parity-2026-08-25.md` (local).

## User-facing surfaces

- **Markdown negotiation**: `Accept: text/markdown` on `/`, `/en/`, `/nl/` and the localized `/about`, `/contact` and `/privacy` pages returns `IsagentreadyWeb.SiteMarkdown` renderers built from the same copy as the LiveViews (`text/markdown`, `Vary: Accept, Accept-Language`). Cloudflare probes the URL the root redirects to, so the locale home must negotiate too. Other locale pages stay pinned to HTML (`PublicReportNegotiation` + `put_html_format`).
- **Agent resource registry**: `IsagentreadyWeb.AgentResources` is the single list of discovery documents; the `Link` header, the head `<link>` tags, the ai-catalog entries and the Markdown endpoint index derive from it, and a test asserts every registered path is routed.
- **Real 404s in every representation** (`IsagentreadyWeb.NotFound`): Markdown clients get `SiteMarkdown.not_found/2` (sitemap, llms.txt, developer hub links), JSON clients get RFC 9457 problem details built by `Api.ProblemController.body/5`, browsers get the HTML 404. `SetLocale` redirects `/rankings` to `/en/rankings` (not `/en`), swaps locale-shaped prefixes (`/de/about` to `/en/about`), and unrouted `/.well-known/*` paths 404 directly. The browser pipeline accepts `json` so an API client never gets a 406.
- **Trust anchor pages**: `/:locale/contact` (`ContactLive`) and `/:locale/privacy` (`PrivacyLive`), bilingual copy as `{en, nl}` data, linked from the footer and the sitemap, with `ContactPage` / `WebPage` JSON-LD. The Organization node carries `description`, `contactPoint` (email from `config :isagentready, :contact_email`, override with `CONTACT_EMAIL`) and a `PostalAddress`.
- **RateLimit headers** on every `/api`, `/mcp` and `/a2a` response: `RateLimit-Policy`, `RateLimit` (draft-ietf-httpapi-ratelimit-headers) plus `RateLimit-Limit/Remaining/Reset`; `RateLimit.check_api_state/1` exposes the quota of `/api` and `/a2a` (100 per IP per hour), and `RateLimit.check_mcp_state/1` the separate quota of `/mcp` (1000 per IP per hour, because one MCP session sends several requests and hosted MCP clients share egress IPs). Discovery files use their own bucket (1000). 429 responses keep `Retry-After`, and each 429 writes one log line `Rate limited bucket=<bucket> client=<label> path=<path>`; the label is an HMAC of the IP with the endpoint secret, never the IP itself.
- **MCP methods**: `GET`/`DELETE /mcp` answer 405 with `Allow: POST` (no SSE stream, no client-terminated sessions), routed outside the `:api` pipeline so a `text/event-stream` Accept header never trips `accepts`.
- **ARD ai-catalog**: `/.well-known/ai-catalog.json` (ai-catalog 1.0: `specVersion`, `host`, `entries[].identifier` as `urn:air:...`, exactly one `url`), advertised via the `Link` header (`rel="ai-catalog"`), `<link rel="ai-catalog">` in the head and `Agentmap:` in robots.txt. The API catalog carries the RFC 9727 catalog context with `item` links; the Agent Skills index uses the canonical agentskills.io `$schema`; `auth.md` names itself in its H1.
- **DNS-AID**: `_index._agents`, `_mcp._agents` and `_a2a._agents` SVCB records live at the registrar (Spaceship, DNSSEC-signed). They are infrastructure, not code.

## Scanner checkpoints added

1.13 soft-404 hygiene (root-level probe, separate from the `/.well-known/` authenticity probe), 1.14 DNS-AID (DoH via the injected fetcher, emerging bonus, skip on resolver errors), 2.9 trust anchor pages (`StructuredDataChecker` now receives `fetcher:`; soft-404 detection compares against the home page), 4.22 API error responses (probe under the documented API base, trimmed so it never lands on a `{param}` route), 4.23 optional rate-limit evidence, and 4.24 developer docs discoverability. Retired 3.16 remains historical only. Details: `scanner-specification.md`.

## Edge cases and decisions

- Shared helpers: `Helpers.visible_text/1` (bounded to 256 KB), `Helpers.forward_process_dict/0`, `ResponseAuthenticity.same_origin_links/2`, `Support.rate_limit_header_subset/1`.
- Trust-page fetches run concurrently under a 5 s bound so the structured-data category stays inside the scanner's 15 s budget.
- Methodology version `2026-09-02` added these rules. The current version is `2026-10-22`. Older supported versions stay readable. Retired 2.5, 3.8, 3.16, 4.2 and 4.8 remain registered for historical reports.
- After deploying, rescan on both external scanners: `POST https://isitagentready.com/api/scan` and the Rescan button on `https://is-agentic.com/scan/isagentready.com`.
