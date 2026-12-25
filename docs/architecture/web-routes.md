# Web routes

Status: in production. First version: 2026-12-02. "Phoenix", "Elixir" and "Oban" name the former application and its parts. Its files (for example `lib/isagentready/...` and `*.exs`) are not in this repository.

This table lists each route of the Phoenix router (`lib/isagentready_web/router.ex`) and its place in the TypeScript workspace. It also lists the new routes. The URLs are the same as in Phoenix. [Rankings and compare pages](rankings-pages.md) describes the rankings and compare routes. The site ranks in search, so each path, each redirect and each status code stays the same.

## How to read the table

- **Owner**: the unit that builds the route. `shell` is the web shell (this document, the layout, the content pages and the blog). The other owners are `scan page`, `rankings and compare`, `tools`, `monitoring`, `site audits`, `API`, `rendering` and `leads`.
- **File**: the route file in `apps/web/src/routes`, or the module that serves the path.
- **State**: `done` (the route works as in Phoenix), `stub` (the file exists and renders the shell with a "not available yet" state, or answers 501 for a server route), `forward` (the Worker forwards the request to the API Worker through the service binding), `static` (a file in `apps/web/public`), `pipeline` (the request pipeline in `apps/web/src/shell/pipeline.ts` answers).

The [monitoring pages](monitoring-pages.md) document lists the implemented states and the remaining parity checks.

A stub owner replaces the body of the stub file. The owner does not need to change a shell file. [Web pages](../development/web-pages.md) describes how to build a page on the shell.

## Request pipeline

`apps/web/src/server.ts` sends each request through `handleStageRequest` in `apps/web/src/shell/pipeline.ts`. On a stage that blocks search indexing, this function answers `/robots.txt` with a file that disallows every path. It also adds `X-Robots-Tag` to each other response that has none. `handleRequest` then applies these steps in this order:

1. Host redirect (`SiteResolver`): `www.<host>` and `isagentready.nl` get a 301 to the bare host, with the path and the query.
2. `/health`: `200 ok` as plain text.
3. API paths: forward to the API Worker (see the API rows).
4. A `POST` of an outcome import: `server/monitoring-outcomes.ts` answers with its own body limit. See [monitoring pages](monitoring-pages.md#outcome-imports).
5. A body over 1 MiB: `413`. This limit applies to each request below.
6. `/`: 302 to `/<locale>/` from `Accept-Language`, with `Vary: Accept-Language, Accept`.
7. A path below `/:locale/audits`: the brand redirect of the WebMCP site, the owner cookie and the private headers of `SiteAuditSession` (`shell/site-audit-session.ts`), around steps 9, 10 and 11. See [site audit pages](site-audit-pages.md).
8. `/_serverFn/`: a server function of TanStack Start.
9. Routes outside `/:locale` that the router serves (`/sitemap.xml`, `/feed.xml`, server routes): TanStack Start.
10. A first path segment that is not `en` or `nl`: the redirect rules of `SetLocale` and `LocaleRedirectController.legacy_redirect`, or a 404.
11. Each other request: TanStack Start, then the browser headers (CSP with a nonce, HSTS, `Referrer-Policy`, `X-Content-Type-Options`, `X-Permitted-Cross-Domain-Policies`, `Link`, `Cache-Control`).

Some paths get private headers on each response:

- A page scan path gets `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex` (`shell/page-scan-private.ts`).
- A site scan path with `?page=` gets `Referrer-Policy: same-origin` and `X-Robots-Tag: noindex`, because the query holds a URL that the visitor entered.
- A monitoring path gets the headers of `shell/monitoring-private.ts`, and a path of a lead link gets the headers of `shell/leads-private.ts`.
- A page of a lead link or of a monitoring link with a token has a strict CSP and no analytics.

Static files in `apps/web/public` do not reach the Worker. The assets layer of Cloudflare serves them, as `Plug.Static` serves them before the Phoenix router.

## Routes outside the locale scope

| Method | Path | Phoenix | Owner | File | State |
| --- | --- | --- | --- | --- | --- |
| GET | `/health` | `HealthController.index` | shell | `shell/pipeline.ts` | pipeline |
| GET | `/health/detailed` | `HealthController.detailed` | shell | `routes/health/detailed.ts` | done |
| GET | `/unsubscribe/:token` | `LeadController` | leads | `routes/unsubscribe/$token.ts` (301 to `/en/unsubscribe/:token`) | done |
| POST | `/unsubscribe/:token` | `LeadController.one_click_unsubscribe` | leads | `routes/unsubscribe/$token.ts` | done |
| POST | `/billing/site-audits/webhook` | `SiteAuditWebhookController.create` | site audits | `apps/api/src/siteAudits/webhook.ts` | forward |
| GET | `/sitemap.xml` | `SitemapController.index` | shell | `routes/sitemap[.]xml.ts` | done |
| GET | `/sitemaps/:filename` | `SitemapController.show` | shell | `routes/sitemaps/$filename.ts` | done |
| GET | `/feed.xml` | `FeedController.redirect_to_default` | shell | `routes/feed[.]xml.ts` | done |
| GET | `/favicon/:domain` | `FaviconController.show` | API | `routes/favicon/$domain.ts` forwards to the API Worker | forward |
| GET | `/og/scan/:domain` | `OgImageController.show` | rendering | `routes/og/scan/$domain.ts` (the API Worker renders the image) | done |
| GET | `/badge/:domain` | `BadgeController.show` | API (`badgeRoute`) | `routes/badge/$domain.ts` (passes the request to the API Worker) | done |
| GET | `/.well-known/agent.json` | `WellKnownController.agent` | API | API Worker | forward |
| GET | `/.well-known/agent-card.json` | `WellKnownController.agent` | API | API Worker | forward |
| GET | `/.well-known/mcp.json` | `WellKnownController.mcp` | API | API Worker | forward |
| GET | `/.well-known/mcp/server-card.json` | `WellKnownController.server_card` | API | API Worker | forward |
| GET | `/.well-known/agents.json` | `WellKnownController.agents` | API | API Worker | forward |
| GET | `/.well-known/api-catalog` | `WellKnownController.api_catalog` | API | API Worker | forward |
| GET | `/.well-known/ai-catalog.json` | `WellKnownController.ai_catalog` | API | API Worker | forward |
| GET | `/.well-known/agent-skills/index.json` | `WellKnownController.agent_skills` | API | API Worker | forward |
| GET | `/.well-known/skills/index.json` | `WellKnownController.agent_skills` | API | API Worker | forward |
| GET | `/.well-known/agent-skills/:name/SKILL.md` | `WellKnownController.skill` | API | API Worker | forward |
| GET | `/mcp/server-card` | `WellKnownController.server_card` | API | API Worker | forward |
| GET | `/AGENTS.md` | `WellKnownController.agents_md` | API | API Worker | forward |
| GET | `/auth.md` | `WellKnownController.auth_md` | API | API Worker | forward |
| POST | `/mcp` | `McpController.handle` | API | API Worker | forward |
| any | `/mcp` | `McpController.method_not_allowed` | API | API Worker | forward |
| GET | `/api/v1/scan/:domain` | `Api.V1.ScanController.show` | API | API Worker | forward |
| POST | `/api/v1/scan` | `Api.V1.ScanController.create` | API | API Worker | forward |
| POST | `/api/v1/scans/:id/cancel` | none (new) | API | API Worker | forward |
| GET | `/api/v1/scans/:id/progress` | none (new, WebSocket) | API | API Worker | forward |
| GET | `/api/v2/scans/:domain/report` | none (new) | API | API Worker | forward |
| POST | `/api/v2/page-scans` | none (new) | API | API Worker, only with `PAGE_SCANS_ENABLED` | forward |
| GET | `/api/v2/page-scans/latest` | none (new) | API | API Worker, only with `PAGE_SCANS_ENABLED` | forward |
| GET | `/api/v2/page-scans/:id` | none (new) | API | API Worker, only with `PAGE_SCANS_ENABLED` | forward |
| GET | `/api/v1/rankings` | `Api.V1.ScanController.rankings` | API | API Worker | forward |
| GET | `/api/v1/discoverability/probe-set` | `Api.V1.DiscoverabilityProbeSetController.show` | API | API Worker | forward |
| GET | `/api/v2/rankings` | `Api.V2.RankingsController.index` | API | API Worker | forward |
| GET | `/api/v2/benchmarks/state-of-agent-ready-web/:version` | `Api.V2.BenchmarkController.show` | API | API Worker | forward |
| GET | `/api/v2/checkpoints` | `Api.V2.CheckpointController.index` | API | API Worker | forward |
| GET | `/api/v2/checkpoints/:id` | `Api.V2.CheckpointController.show` | API | API Worker | forward |
| GET | `/api/v2/methodology` | `Api.V2.MethodologyController.show` | API | API Worker | forward |
| GET | `/api/v2/methodology/changelog` | `Api.V2.MethodologyController.changelog` | API | API Worker | forward |
| GET | `/api/v2/methodology/:version` | `Api.V2.MethodologyController.show` | API | API Worker | forward |
| GET | `/api/v2/methodology/:version/scoring` | `Api.V2.MethodologyController.scoring` | API | API Worker | forward |
| POST | `/api/v1/monitoring/sites` | `Api.V1.Monitoring.SiteController.create` | API | API Worker | forward |
| POST | `/api/v1/monitoring/sites/:site_id/recovery` | `Api.V1.Monitoring.SiteController.recovery` | API | API Worker | forward |
| POST | `/api/v1/monitoring/sites/:site_id/outcome-imports/search-console` | `Api.V1.OutcomeImportController.search_console` | API | API Worker | forward |
| POST | `/api/v1/monitoring/sites/:site_id/outcome-imports/crawler-log` | `Api.V1.OutcomeImportController.crawler_log` | API | API Worker | forward |
| DELETE | `/api/v1/monitoring/sites/:site_id/outcome-imports/:batch_id` | `Api.V1.OutcomeImportController.delete` | API | API Worker | forward |
| GET | `/api/v1/monitoring/sites/:site_id/outcomes` | `Api.V1.OutcomeController.index` | API | API Worker | forward |
| POST | `/api/v1/monitoring/sites/:site_id/interventions` | `Api.V1.OutcomeController.create_intervention` | API | API Worker | forward |
| DELETE | `/api/v1/monitoring/sites/:site_id/interventions/:intervention_id` | `Api.V1.OutcomeController.delete_intervention` | API | API Worker | forward |
| POST | `/api/v1/monitoring/sites/:site_id/discoverability-observations` | `Api.V1.DiscoverabilityObservationController.create` | API | API Worker | forward |
| DELETE | `/api/v1/monitoring/sites/:site_id/discoverability-observations/:batch_id` | `Api.V1.DiscoverabilityObservationController.delete` | API | API Worker | forward |
| POST | `/api/v1/monitoring/sites/:site_id/verify` | `Api.V1.Monitoring.SiteController.verify` | API | API Worker | forward |
| GET | `/api/v1/monitoring/sites/:site_id` | `Api.V1.Monitoring.SiteController.show` | API | API Worker | forward |
| PATCH | `/api/v1/monitoring/sites/:site_id` | `Api.V1.Monitoring.SiteController.update` | API | API Worker | forward |
| DELETE | `/api/v1/monitoring/sites/:site_id` | `Api.V1.Monitoring.SiteController.delete` | API | API Worker | forward |
| GET | `/api/v1/monitoring/sites/:site_id/status` | `Api.V1.Monitoring.SiteController.status` | API | API Worker | forward |
| GET | `/api/v1/monitoring/sites/:site_id/policy` | `Api.V1.Monitoring.PolicyController.show` | API | API Worker | forward |
| POST | `/api/v1/monitoring/sites/:site_id/policies` | `Api.V1.Monitoring.PolicyController.create` | API | API Worker | forward |
| GET | `/api/v1/monitoring/sites/:site_id/history` | `Api.V1.Monitoring.HistoryController.index` | API | API Worker | forward |
| GET | `/api/v1/monitoring/sites/:site_id/runs/:run_id/diff` | `Api.V1.Monitoring.HistoryController.diff` | API | API Worker | forward |
| POST | `/api/v1/monitoring/sites/:site_id/channels` | `Api.V1.Monitoring.ChannelController.create` | API | API Worker | forward |
| POST | `/api/v1/monitoring/sites/:site_id/channels/:channel_id/rotate-secret` | `Api.V1.Monitoring.ChannelController.rotate_secret` | API | API Worker | forward |
| DELETE | `/api/v1/monitoring/sites/:site_id/channels/:channel_id` | `Api.V1.Monitoring.ChannelController.delete` | API | API Worker | forward |
| any | `/api/*path` | `Api.ProblemController.not_found` | API | API Worker | forward |
| POST | `/a2a/v1/message:operation` | `A2aController.message_operation` | API | API Worker | forward |
| GET | `/a2a/v1/tasks` | `A2aController.list_tasks` | API | API Worker | forward |
| POST | `/a2a/v1/tasks/:operation` | `A2aController.task_operation` | API | API Worker | forward |
| POST | `/a2a/v1/tasks/:id/pushNotificationConfigs` | `A2aController.unsupported_push_notifications` | API | API Worker | forward |
| GET | `/a2a/v1/tasks/:id/pushNotificationConfigs/:config_id` | `A2aController.unsupported_push_notifications` | API | API Worker | forward |
| GET | `/a2a/v1/tasks/:id/pushNotificationConfigs` | `A2aController.unsupported_push_notifications` | API | API Worker | forward |
| DELETE | `/a2a/v1/tasks/:id/pushNotificationConfigs/:config_id` | `A2aController.unsupported_push_notifications` | API | API Worker | forward |
| GET | `/a2a/v1/extendedAgentCard` | `A2aController.unsupported_extended_agent_card` | API | API Worker | forward |
| GET | `/a2a/v1/tasks/:id` | `A2aController.get_task` | API | API Worker | forward |
| GET | `/openapi.json` | `Plug.Static` (`priv/static/openapi.json`) | API | API Worker | forward |
| GET | `/` | `LocaleRedirectController.index` | shell | `shell/pipeline.ts` | pipeline |
| GET | `/*path` | `LocaleRedirectController.legacy_redirect` | shell | `shell/redirects.ts` | pipeline |

The API Worker serves `/openapi.json` because the API unit derives the document from its `HttpApi` definition. An unknown API path gets the 404 of the API Worker.

The development routes of Phoenix (`/dev/dashboard`, `/dev/mailbox`, `/dev/og/preview/:domain`, `/storybook`) have no port. Storybook of the design system runs from `packages/ui`.

## Static files

`Plug.Static` serves these paths from `priv/static`. The web app serves the same files from `apps/web/public`.

| Path | Owner | State |
| --- | --- | --- |
| `/robots.txt` | shell | static |
| `/llms.txt` | shell | static |
| `/llms-full.txt` | shell | static |
| `/site.webmanifest` | shell | static |
| `/favicon.ico`, `/favicon.svg`, `/favicon-16x16.png`, `/favicon-32x32.png`, `/favicon-96x96.png`, `/apple-touch-icon.png`, `/android-chrome-192x192.png`, `/android-chrome-512x512.png` | shell | static |
| `/images/*` | shell | static |
| `/tools/discoverability-probe.mjs` | shell | static |

## Routes in the locale scope

Each path starts with `/:locale`, where the locale is `en` or `nl`.

| Method | Path | Phoenix | Owner | File | State |
| --- | --- | --- | --- | --- | --- |
| GET | `/:locale` | `HomeLive` | shell | `routes/$locale/index.tsx` | done |
| GET | `/:locale/about` | `AboutLive` | shell | `routes/$locale/about.tsx` | done |
| GET | `/:locale/contact` | `ContactLive` | shell | `routes/$locale/contact.tsx` | done |
| GET | `/:locale/privacy` | `PrivacyLive` | shell | `routes/$locale/privacy.tsx` | done |
| GET | `/:locale/scanner-identity` | none (new) | shell | `routes/$locale/scanner-identity.tsx` | done |
| GET | `/:locale/developers` | `DeveloperLive` | shell | `routes/$locale/developers.tsx` | done |
| GET | `/:locale/methodology` | `MethodologyLive` | shell | `routes/$locale/methodology/index.tsx` | done |
| GET | `/:locale/methodology/:version` | none (new) | shell | `routes/$locale/methodology/$version.tsx` (302 to `/:locale/methodology` for the current version, 404 for an unknown version) | done |
| GET | `/:locale/methodology/checkpoints/:id` | `CheckpointLive` | shell | `routes/$locale/methodology/checkpoints/$id.tsx` | done |
| GET | `/:locale/blog` | `BlogLive` | shell | `routes/$locale/blog/index.tsx` | done |
| GET | `/:locale/blog/:slug` | `BlogPostLive` | shell | `routes/$locale/blog/$slug.tsx` | done |
| GET | `/:locale/feed.xml` | `FeedController.index` | shell | `routes/$locale/feed[.]xml.ts` | done |
| GET | `/:locale/scan/*domain_path` | `ScanLive` | scan page | `routes/$locale/scan/$.tsx` | done ([scan page](scan-page.md)) |
| GET, POST | `/:locale/scan/<domain>/pages/<page scan id>` | none (new) | scan page | `routes/$locale/scan/$.tsx` | done ([page scans](page-scans.md)). 404 while the flag of the API Worker is off. |
| POST | `/:locale/scan`, `/:locale/scan/<domain>` | none (the forms of `ScanLive` and `LeadFormComponent` need JavaScript in Phoenix) | scan page | `routes/$locale/scan/$.tsx` | done (new: the forms without JavaScript) |
| GET | `/:locale/rankings` | `RankingsLive` | rankings and compare | `routes/$locale/rankings/index.tsx` | done |
| GET | `/:locale/rankings/:industry` | `RankingsLive` | rankings and compare | `routes/$locale/rankings/$industry.tsx` | done |
| GET | `/:locale/compare` | `CompareLive` | rankings and compare | `routes/$locale/compare/index.tsx` | done |
| GET | `/:locale/compare/:domain_a` | `CompareLive` | rankings and compare | `routes/$locale/compare/$domainA/index.tsx` | done |
| GET | `/:locale/compare/:domain_a/:domain_b` | `CompareLive` | rankings and compare | `routes/$locale/compare/$domainA/$domainB.tsx` | done |
| POST | `/:locale/compare/:domain_a/:domain_b` | none (LiveView event) | rankings and compare | `routes/$locale/compare/$domainA/$domainB.tsx` | done |
| GET | `/:locale/research/state-of-agent-ready-web` | `BenchmarkLive` | rankings and compare | `routes/$locale/research/state-of-agent-ready-web/index.tsx` | done |
| GET | `/:locale/research/state-of-agent-ready-web/:version` | `BenchmarkLive` | rankings and compare | `routes/$locale/research/state-of-agent-ready-web/$version.tsx` | done |
| GET | `/:locale/tools` | `ToolsLive` | tools | `routes/$locale/tools/index.tsx` | done |
| GET | `/:locale/tools/robots-txt-tester` | `RobotsTesterLive` | tools | `routes/$locale/tools/robots-txt-tester.tsx` | done |
| POST | `/:locale/tools/robots-txt-tester` | (new: the form post without JavaScript) | tools | `routes/$locale/tools/robots-txt-tester.tsx` | done |
| GET | `/:locale/tools/llms-txt-generator` | `LlmsTxtGeneratorLive` | tools | `routes/$locale/tools/llms-txt-generator.tsx` | done |
| POST | `/:locale/tools/llms-txt-generator` | (new: the form post without JavaScript) | tools | `routes/$locale/tools/llms-txt-generator.tsx` | done |
| GET | `/:locale/tools/structured-data-validator` | `StructuredDataValidatorLive` | tools | `routes/$locale/tools/structured-data-validator.tsx` | done |
| POST | `/:locale/tools/structured-data-validator` | (new: the form post without JavaScript) | tools | `routes/$locale/tools/structured-data-validator.tsx` | done |
| GET | `/:locale/monitoring` | `MonitoringLive` | monitoring | `routes/$locale/monitoring/index.tsx` | done ([monitoring pages](monitoring-pages.md)) |
| POST | `/:locale/monitoring` | none (LiveView events) | monitoring | `routes/$locale/monitoring/index.tsx` | done |
| GET | `/:locale/monitoring/:site_id` | `MonitoringLive` | monitoring | `routes/$locale/monitoring/$siteId/index.tsx` | done |
| POST | `/:locale/monitoring/:site_id` | none (LiveView events) | monitoring | `routes/$locale/monitoring/$siteId/index.tsx` | done |
| POST | `/:locale/monitoring/:site_id/outcome-imports/{search-console,crawler-log}` | none (LiveView upload) | monitoring | `server/monitoring-outcomes.ts` | pipeline |
| GET | `/:locale/monitoring/access` | `MonitoringAccessController.show` | monitoring | `routes/$locale/monitoring/access.tsx` | done |
| POST | `/:locale/monitoring/access` | `MonitoringAccessController.confirm` | monitoring | `routes/$locale/monitoring/access.tsx` | done |
| GET | `/:locale/monitoring/email/verify` | `MonitoringEmailController.email_form` | monitoring | `routes/$locale/monitoring/email/verify/index.tsx` | done |
| POST | `/:locale/monitoring/email/verify` | `MonitoringEmailController.verify_email` | monitoring | `routes/$locale/monitoring/email/verify/index.tsx` | done |
| GET | `/:locale/monitoring/email/verify/:token` | `MonitoringEmailController.email_form` | monitoring | `routes/$locale/monitoring/email/verify/$token.tsx` | done |
| POST | `/:locale/monitoring/email/verify/:token` | `MonitoringEmailController.verify_email` | monitoring | `routes/$locale/monitoring/email/verify/$token.tsx` | done |
| GET | `/:locale/monitoring/recovery` | `MonitoringEmailController.recovery_form` | monitoring | `routes/$locale/monitoring/recovery/index.tsx` | done |
| POST | `/:locale/monitoring/recovery` | `MonitoringEmailController.confirm_recovery` | monitoring | `routes/$locale/monitoring/recovery/index.tsx` | done |
| GET | `/:locale/monitoring/recovery/:token` | `MonitoringEmailController.recovery_form` | monitoring | `routes/$locale/monitoring/recovery/$token.tsx` | done |
| POST | `/:locale/monitoring/recovery/:token` | `MonitoringEmailController.confirm_recovery` | monitoring | `routes/$locale/monitoring/recovery/$token.tsx` | done |
| POST | `/:locale/monitoring/ownership/check` | `MonitoringOwnershipController.create` | monitoring | `routes/$locale/monitoring/ownership/check.ts` | done |
| POST | `/:locale/monitoring/workspace` | `MonitoringWorkspaceController.create` | monitoring | `routes/$locale/monitoring/workspace.ts` | done |
| GET | `/:locale/monitoring/:site_id/legacy-access` | `MonitoringAccessController.legacy_show` | monitoring | `routes/$locale/monitoring/$siteId/legacy-access.tsx` | done |
| POST | `/:locale/monitoring/:site_id/legacy-access` | `MonitoringAccessController.legacy_create` | monitoring | `routes/$locale/monitoring/$siteId/legacy-access.tsx` | done |
| POST | `/:locale/monitoring/logout` | `MonitoringAccessController.delete` | monitoring | `routes/$locale/monitoring/logout.ts` | done |
| GET | `/:locale/audits` | `SiteAuditLive` | site audits | `routes/$locale/audits/index.tsx` | done |
| GET | `/:locale/audits/:id` | `SiteAuditLive` | site audits | `routes/$locale/audits/$id/index.tsx` | done |
| POST | `/:locale/audits/checkout` | `SiteAuditController.checkout` | site audits | `routes/$locale/audits/checkout.ts` | done |
| GET | `/:locale/audits/access` | `SiteAuditController.access` | site audits | `routes/$locale/audits/access.ts` | done |
| GET | `/:locale/audits/:id/access-link` | `SiteAuditController.access_link` | site audits | `routes/$locale/audits/$id/access-link.ts` | done |
| POST | `/:locale/audits/:id/recheck` | `SiteAuditController.recheck` | site audits | `routes/$locale/audits/$id/recheck.ts` | done |
| POST | `/:locale/audits/:id/retry` | `SiteAuditController.retry` | site audits | `routes/$locale/audits/$id/retry.ts` | done |
| POST | `/:locale/audits/:id/resume` | `SiteAuditController.resume` | site audits | `routes/$locale/audits/$id/resume.ts` | done |
| GET | `/:locale/audits/:id/export/:format` | `SiteAuditController.export` | site audits | `routes/$locale/audits/$id/export/$format.ts` | done |
| GET | `/:locale/verify/:token` | `LeadController.verify_form` | leads | `routes/$locale/verify/$token.tsx` | done |
| POST | `/:locale/verify/:token` | `LeadController.verify` | leads | `routes/$locale/verify/$token.tsx` | done |
| GET | `/:locale/unsubscribe/:token` | `LeadController.unsubscribe_form` | leads | `routes/$locale/unsubscribe/$token.tsx` | done |
| POST | `/:locale/unsubscribe/:token` | `LeadController.unsubscribe` | leads | `routes/$locale/unsubscribe/$token.tsx` | done |
| GET | `/:locale/reports/:token` | `ReportController.download` | rendering | `routes/$locale/reports/$token.ts` (the API Worker checks the token and reads the PDF) | done |

## Free tools

State of each tool route on 2026-12-02: done. [Tools runtime](tools-runtime.md) describes where a tool request runs and its limits.

| Route | Server | Without JavaScript | With JavaScript |
| --- | --- | --- | --- |
| `/:locale/tools` | Renders the catalog | Complete | The same |
| `/:locale/tools/robots-txt-tester` | GET renders the empty form. POST runs the form and renders the result. | Fetch mode works. The mode toggle needs JavaScript, as in Phoenix. | The toggle, the loading state and the result without a reload (`runTool` server function) |
| `/:locale/tools/llms-txt-generator` | GET renders the empty fields. POST runs a prefill or renders the fields (`_action=update`). | The prefill and an update button below the fields | The text updates 300 ms after a change (`renderLlmsText`) |
| `/:locale/tools/structured-data-validator` | As the robots.txt tester | Fetch mode works | As the robots.txt tester |

The POST routes are new. Phoenix sent each form over the LiveView socket, so a page without JavaScript did nothing. A POST from another origin runs no tool.

A WebMCP Audit host gets a 302 to the same tool path on IsAgentReady, as `ToolPage.redirect_to_isagentready/2` did.

Comparison with Phoenix on 2026-12-02 (`compare-phoenix.ts --only=/tools` and `compare-tool-results.ts`, both servers in development mode, machine load 70 to 220 from other work):

| Check | Result |
| --- | --- |
| Status, headers, head, visible text, heading outline, links and JSON-LD of the 8 empty pages | Equal (0 differences) |
| Screenshots of the empty pages, 32 comparisons | 0.00 % except desktop light at 0.34 % to 0.37 %, the same difference as on each shell page |
| Results of the robots.txt paste mode, an invalid domain, the structured data paste mode, an empty paste and the llms.txt fields, both locales, 40 comparisons | Visible text of `<main>` equal in each. 36 screenshots at 0.00 % to 0.01 %. The structured data paste on mobile: 0.80 % to 0.81 %, from the scroll position inside the textarea; the result is equal. |

The fetch results cannot be compared with Phoenix on the fixture sites: the fixture hosts resolve to 127.0.0.1, which the Phoenix fetcher refuses. The stack lane tests these results.

Differences that stay, each with its reason:

| Difference | Reason |
| --- | --- |
| A parse error shows "unexpected character" or "unexpected end of input", not the text of the Jason parser | The port returns a reason code, not the parser text, which quoted a byte of the input. |
| A site value shows at most 300 characters, and a list at most 100 items with the count of the rest | A hostile site could make a page of many megabytes. |
| Control characters and direction overrides of a site value show as U+FFFD | They can make a value read as another value (for example `gnp.exe` with an override). |
| "Run the full scan" posts `scan[url]` to `/:locale/scan`, or navigates to the scan page with JavaScript | Phoenix started the scan from the LiveView. The scan page unit owns the start, as for the scan form of the shell. A scan rate limit shows on the scan page, not below the button. |
| "The free tools are busy" | New: no tool runner was ready in 20 s, or the address of the visitor already runs a fetch. |
| The 21st fetch of one address in a minute shows the rate limit text | New burst limit of the fetch modes (not of a paste or invalid input). See [tools runtime](tools-runtime.md). |
| No `_isagentready_key` cookie; `iar_session` instead | The Worker has no Phoenix session. |

## Markdown representations

The `:locale` pipeline of Phoenix (`PublicReportNegotiation`) serves Markdown on `/:locale`, `/:locale/about`, `/:locale/contact`, `/:locale/privacy` and the scan report routes when `Accept` prefers `text/markdown`. `GET /` and the 404 page also answer in Markdown. The shell serves the site pages. The scan page unit serves the scan report Markdown (`server/scan-markdown.ts`).
