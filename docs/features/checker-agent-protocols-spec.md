# Agent Protocols Checker Contract

> **Historical note:** This document describes the superseded Elixir agent protocols checker. For the current `2027-01` TypeScript scanner specification, see [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md).

Category 4 contributes 15% of the stable-core overall score when applicable surfaces are detected. `AgentProtocolChecker` is the public façade. It accepts the page URL, HTML, headers, and an optional injected fetcher, then returns one category result with the registered protocol checkpoints.

## Architecture

The façade parses HTML once, derives the base URL and domain, starts ordered protocol probe tasks, applies a 14 second inner budget, assembles results in numeric order, and totals scores. Protocol behavior is owned by focused modules under `lib/isagentready/scanning/checkers/agent_protocols/`:

- `WebMCP`: 4.1, 4.7, and 4.9, including at most five same-origin scripts of at most 500,000 bytes each. The rule applies to the URL in the page: a script URL of the site that redirects to another origin still counts. A browser runs a classic script after such a redirect. It runs a module script, or a script with `crossorigin`, only when CORS allows it. The scanner does not check that.
- `A2A`: 4.3 and the parsed Agent Card reused by commerce.
- `MCP`: 4.4 and 4.18.
- `OpenAPI`: 4.5 and 4.17, with one fetched document reused for quality scoring.
- `LiveVerification`: 4.19 and 4.20, using only safe same-origin read-only requests.
- `AICatalog`: 4.21, emerging bonus evidence discovered from a Link header or well-known fallback.
- `ApiHygiene`: 4.22 (structured JSON error on an unknown API path), 4.23 (RateLimit headers observed on the live probes of 4.19 and 4.22) and 4.24 (developer docs linked from the home page).
- `Discovery`: 4.6 and 4.10.
- `Skills`: 4.11 and strict v0.2.0 classification.
- `Commerce`: the two-signal classifier and 4.12 through 4.16.
- `Support`: JSON probing, parsing, conditional skip results, and shared string validation.

Protocol modules fetch through the injected fetcher. A full scan supplies one scan-scoped `CachedFetcher`, keyed by `{function, url}`, so logical GET consumers of the same endpoint share one upstream request. Stateful MCP POST requests always bypass the cache.

## Checkpoints and scoring

The output order is fixed:

`4.1`, `4.3`, `4.4`, `4.5`, `4.6`, `4.7`, `4.9`, `4.10`, `4.11`, `4.12`, `4.13`, `4.14`, `4.15`, `4.16`, `4.17`, `4.18`, `4.19`, `4.20`, `4.21`, `4.22`, `4.23`, `4.24`.

| ID | Surface | Max | Applicability |
| --- | --- | ---: | --- |
| 4.1 | WebMCP declarative or imperative API | 25 | Detected MCP surface |
| 4.3 | A2A Agent Card | 25 | Detected API surface |
| 4.4 | MCP discovery | 10 | Detected API surface |
| 4.5 | OpenAPI or Swagger | 20 | Detected API surface |
| 4.6 | agents.json | 10 | Detected API surface |
| 4.7 | Declarative form quality | 20 | Detected MCP surface and current declarative WebMCP |
| 4.9 | Interactive surface coverage | 20 | Detected MCP and interactive page surface |
| 4.10 | RFC 9727 API Catalog | 10 | Detected API surface |
| 4.11 | Agent Skills index | 10 | Detected API surface |
| 4.12 | x402 | 5 | Commerce site |
| 4.13 | MPP | 5 | Commerce site |
| 4.14 | UCP | 5 | Commerce site |
| 4.15 | ACP | 5 | Commerce site |
| 4.16 | AP2 | 5 | Commerce site and A2A data |
| 4.17 | OpenAPI actionability | 15 | Detected API or commerce surface and valid OpenAPI document |
| 4.18 | MCP server card quality | 15 | Detected API surface and MCP discovery document |
| 4.19 | Live OpenAPI verification | 10 | Detected API with a safe unauthenticated GET |
| 4.20 | Live MCP verification | 10 | Detected streamable HTTP MCP surface |
| 4.21 | AI Catalog | 10 | Always visible as emerging bonus evidence |
| 4.22 | API error responses | 10 | OpenAPI discovered with a same-origin server |
| 4.23 | API rate-limit headers | 5 | A live probe (4.19 or 4.22) observed an HTTP response |
| 4.24 | Developer docs discoverability | 5 | OpenAPI, MCP or A2A surface detected |

An inapplicable checkpoint stays present with `status: :skip`, zero score, and zero maximum. The versioned methodology calculates the headline from applicable stable-core checkpoints. Emerging AI Catalog evidence is reported separately and never changes the headline denominator.

Current WebMCP detection recognizes the current `document.modelContext.registerTool` and `window.toolManager.registerTool` (with `naturalLanguageProperties` containing required `description`, `inputSchema`, and `outputSchema`, plus optional `annotations`) imperative APIs and current declarative attributes. Legacy syntax can receive partial credit but is identified as legacy. A2A full credit requires the 1.0 fields and a production HTTPS interface; recognized 0.3 cards receive legacy classification.

## Concurrency and failure behavior

The façade preserves task-spec order and forwards non-OTP process dictionary entries into child tasks. A timeout or task exit produces a checkpoint with that probe's requested ID and conditional maximum. It never introduces a shared timeout ID. OpenAPI, MCP, and A2A return parsed data to the façade for dependent checks. Live OpenAPI and MCP verification run in a second bounded parallel wave after discovery.

Tests mirror the public façade and protocol ownership under `test/isagentready/scanning/checkers/agent_protocols/`. Scanner tests additionally cover scan-scoped cache reuse.

Live MCP verification prefers the stateless MCP 2026-07-28 lifecycle. Every modern request carries matching `MCP-Protocol-Version` and `Mcp-Method` headers plus the protocol, client identity, and client capabilities in `_meta`. It falls back once to the legacy initialize/initialized lifecycle only when `server/discover` returns an exact ID-matched HTTP 404 JSON-RPC method-not-found response. Modern discovery and list results require `resultType: complete`, a non-negative integer `ttlMs`, and `cacheScope: private|public`. The randomized modern unknown-method response must also be HTTP 404 with exact method-not-found. Modern errors, transport failures, invalid envelopes, cross-origin responses, 5xx responses, and SSE never trigger fallback. The verifier never calls `tools/call` or `resources/read`.

Live OpenAPI verification selects at most one documented same-origin GET with no path parameters,
required inputs, request body or authentication requirement. It sends no credentials and accepts a
result only when response status and media type match a documented successful response. OpenAPI
references are resolved only inside the selected operation and the bounded root document.

## IsAgentReady MCP delivery contract

The public `/mcp` endpoint supports both stateless `2026-07-28` and session-oriented legacy
`2025-03-26`. Scan tools retain JSON text content as fallback and add the closed
`PublicReport.output_schema/0` plus matching `structuredContent`. Modern `server/discover`,
`tools/list`, `resources/list` and `resources/read` return current result and cache metadata.

The fixed `ui://isagentready/score-report-v2.html` and `ui://isagentready/score-report.html`
resources are exposed through `resources/list` and `resources/read`. The report tools link
version 2. Each is a dependency-free MCP App with no remote scripts, stylesheets, fetch calls
or dynamic HTML injection. Unsupported versions fail explicitly and never silently fall back to a
different protocol era.

### Owner monitoring events

Modern `server/discover` advertises `events`. Legacy `initialize` keeps its tools and resources
capabilities. The modern-only `events/list`, `events/subscribe`, and `events/unsubscribe` methods
require `Authorization: Bearer <management-token>` for a site with current ownership. Public scan
and ranking tools keep anonymous access. Event catalog responses use private, non-stored caching.

The catalog defines `monitoring.regression` and `monitoring.recovery`, with webhook delivery and a
required UUID `arguments.site_id` filter. A subscription requires `delivery.mode: webhook`, an
HTTPS `delivery.url`, and a Standard Webhooks `delivery.secret` with the `whsec_` prefix.
`Mcp-Name` is optional for event methods; when supplied it must match `params.name`.

Subscriptions persist across restarts. Refresh with the same event name, arguments, and callback
URL before `refreshBefore`. The default lifetime is 24 hours, capped at seven days with a minimum
of 60 seconds. `ttlMs: null` grants a finite seven-day lifetime. There is no replay: responses use
`cursor: null` and `truncated: false`, and requests with non-null cursors are rejected. Unsubscribe
uses the same identity and is idempotent. Credential rotation or expired ownership stops delivery.

Callbacks must echo a fresh signed verification challenge before activation. Successful verification
is reused for five minutes by current principal, callback URL, and signing key. Expiry or a key change
requires a new challenge. Only active, unexpired subscriptions for the current principal consume
the subscription quota. Exhaustion returns `-32013` with `data.limit: subscriptions`. Unknown event
names return `-32011`; unsupported delivery modes return `-32014`. Verification and
event delivery validate public destination addresses, pin the connection, preserve TLS hostname
verification, and reject redirects. Callback failures return `-32015` with a safe `data.reason`:
`connection_refused`, `timeout`, `tls_error`, `http_4xx`, `http_5xx`, or `challenge_failed`.
Deliveries use Standard Webhooks signatures over the exact JSON bytes, stable event IDs, fresh
signing timestamps, and `X-MCP-Subscription-Id`. Durable alert and delivery jobs share a transaction.
Only regression and recovery alerts produce these events; methodology changes do not.

The contract follows the [OpenAI MCP events guide](https://developers.openai.com/plugins/build/mcp-events)
and the [draft MCP Events specification](https://github.com/modelcontextprotocol/experimental-ext-triggers-events/blob/main/docs/design-sketch-proposal.md).
