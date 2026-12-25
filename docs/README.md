# Documentation

Architecture, feature specifications, development guides, and operations documentation for IsAgentReady.com.

## Architecture

- [API surface](architecture/api-surface.md)
- [D1 data model](architecture/d1-data-model.md)
- [MCP App views](architecture/mcp-app-views.md)
- [Methodology 2027-01](architecture/methodology-2027-01.md)
- [Methodology proposal (2027-01)](architecture/methodology-proposal.md)
- [Monitoring domain](architecture/monitoring-domain.md)
- [Monitoring pages](architecture/monitoring-pages.md)
- [Page scans (behind a flag)](architecture/page-scans.md)
- [Product domains](architecture/product-domains.md)
- [Public report and result contract](architecture/public-report.md)
- [Rankings and compare pages](architecture/rankings-pages.md)
- [Rendering (PDF reports, OG images, badge)](architecture/rendering.md)
- [Scan page](architecture/scan-page.md)
- [Scan pipeline on Cloudflare](architecture/scan-pipeline.md)
- [Site audit pages](architecture/site-audit-pages.md)
- [Tools runtime](architecture/tools-runtime.md)
- [Cold start of the Durable Objects](architecture/object-cold-start.md): the small init of the objects on the path of a scan and of a tool run.
- [Web routes](architecture/web-routes.md)

## Development

- [Design system](development/design-system.md)
- [Internationalization](development/i18n.md)
- [Outbound transport](development/outbound-transport.md)
- [Local scan tool](development/scan-tool.md)
- [Scanner identity](development/scanner-identity.md)
- [TypeScript toolchain](development/typescript-toolchain.md)
- [UI properties with Bombadil](development/ui-properties.md)
- [Web pages](development/web-pages.md)

## Features and specifications

- [Agent data contract](features/agent-data-contract.md)
- [Agent performance glossary](features/agent-performance-glossary.md)
- [AI Search Signals framing](features/ai-search-signals-framing.md)
- [Fetcher specification](features/fetcher-spec.md)
- [Methodology](features/methodology.md)
- [Monitoring](features/monitoring.md)
- [Site audits](features/site-audits.md)
- [Site audit decisions](features/site-audit-decisions.md)
- [Rankings](features/rankings.md)
- [Free SEO tools](features/seo-tools.md)
- [PDF reports](features/pdf-reports.md)
- [Readiness badge](features/readiness-badge.md)
- [Discoverability probes](features/discoverability-probes.md)
- [Analytics](features/analytics.md)

## Research

- [WebMCP, August 2026](research/webmcp-august-2026.md)

## Operations

- [Observability](operations/observability.md)

## Historical / superseded (Elixir engine)

These documents describe the superseded Elixir scanner and Phoenix application. For the current TypeScript scanner and `2027-01` methodology, see [Methodology 2027-01](architecture/methodology-2027-01.md) and [Scan pipeline on Cloudflare](architecture/scan-pipeline.md).

- [Scanner specification (2026-10-30)](features/scanner-specification.md)
- [Scoring specification](features/scoring-spec.md)
- [Scanner orchestrator contract](features/scanner-orchestrator-spec.md)
- [Checker behaviour specification](features/checker-behaviour-spec.md)
- [Discovery checker specification](features/checker-discovery-spec.md)
- [Structured data checker specification](features/checker-structured-data-spec.md)
- [Semantics checker specification](features/checker-semantics-spec.md)
- [Agent protocols checker contract](features/checker-agent-protocols-spec.md)
- [Security checker specification](features/checker-security-spec.md)
- [WAF / bot protection detection specification](features/waf-detection-spec.md)
- [Design decisions](features/design-decisions.md)
- [Scan UI flow](features/scan-ui-flow.md)
- [External scanner parity](features/external-scanner-parity.md)
- [Lead capture and report verification](features/lead-capture.md)
