/**
 * The parts of the request frame: the privacy rules of the logs, content
 * negotiation, the rate rule of each path and the badge renderer.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { neutralBadge, rankedBadge, rateLimitedBadge, renderBadge } from "../src/badge/badgeSvg.ts";
import { linkHeader } from "../src/discovery/agentResources.ts";
import { acceptsJson, errorFormat } from "../src/http/frame/negotiation.ts";
import { redactPath, scrubUrl } from "../src/http/frame/privacy.ts";
import { rateRule } from "../src/http/frame/rateLimit.ts";
import { elixirBadges } from "./support/elixirBadges.ts";

describe("redactPath (RequestPrivacy.redact_path/1)", () => {
  it("removes a signed token and each segment after it", () => {
    expect(redactPath("/en/verify/SFMyNTY.abc")).toBe("/en/verify/[FILTERED]");
    expect(redactPath("/en//verify/SFMyNTY.abc")).toBe("/en/verify/[FILTERED]");
    expect(redactPath("/unsubscribe/token/extra")).toBe("/unsubscribe/[FILTERED]");
    // The internal download route of the rendering unit carries the report token too.
    expect(redactPath("/internal/reports/download/r1.abc.1.mac")).toBe(
      "/internal/reports/download/[FILTERED]",
    );
    expect(redactPath("/nl/reports/abc")).toBe("/nl/reports/[FILTERED]");
    expect(redactPath("/en/monitoring/recovery/abc")).toBe("/en/monitoring/recovery/[FILTERED]");
    expect(redactPath("/en/monitoring/email/verify/abc")).toBe(
      "/en/monitoring/email/verify/[FILTERED]",
    );
    expect(redactPath("/en/verify%2Fabc")).toBe("/en/verify/[FILTERED]");
  });

  it("keeps each other path as it is", () => {
    expect(redactPath("/api/v2/rankings")).toBe("/api/v2/rankings");
    expect(redactPath("/en/verify")).toBe("/en/verify");
    expect(redactPath("/de/verify/abc")).toBe("/de/verify/abc");
    expect(redactPath("/bad%zz")).toBe("/bad%zz");
  });

  it("filters the value of each sensitive query key", () => {
    expect(
      scrubUrl(new URL("https://x.test/api/v1/x?management_token=abc&page=2&Email=a@b.c")),
    ).toBe("/api/v1/x?management_token=%5BFILTERED%5D&page=2&Email=%5BFILTERED%5D");
  });
});

describe('acceptsJson (accepts(conn, ["json"]))', () => {
  it.each([
    [undefined, undefined, true],
    [undefined, "*/*", true],
    [undefined, "application/json", true],
    [undefined, "Application/JSON; charset=utf-8", true],
    [undefined, "text/html, application/*;q=0.2", true],
    [undefined, "text/html, */*;q=0.1", true],
    [undefined, "text/html", false],
    [undefined, "application/xml", false],
    [undefined, "text/*", false],
    [undefined, "nonsense", false],
    ["json", "text/html", true],
    ["html", "application/json", false],
  ])("_format %s, Accept %s: %s", (format, accept, expected) => {
    expect(acceptsJson(format, accept)).toBe(expected);
  });
});

describe("errorFormat (render_errors of the endpoint)", () => {
  it.each([
    [undefined, "html"],
    ["*/*", "html"],
    ["application/json", "json"],
    ["application/json, text/html", "json"],
    ["text/html, application/json", "html"],
    ["application/json, */*", "html"],
  ])("Accept %s: %s", (accept, expected) => {
    expect(errorFormat(accept)).toBe(expected);
  });
});

describe("rateRule (RateLimiter.rate_check_path/2)", () => {
  it.each([
    ["/health", undefined],
    ["/HEALTH", undefined],
    ["/health/detailed", undefined],
    ["/api/v2/rankings", { bucket: "api", advertise: true }],
    ["/api/", { bucket: "api", advertise: true }],
    ["/API/", { bucket: "api", advertise: true }],
    ["/API/v1/scan/example.com", { bucket: "api", advertise: true }],
    ["/API/v1/scan/example.com/", { bucket: "api", advertise: true }],
    ["/API/v1/scan/example.com;v=1", { bucket: "api", advertise: true }],
    ["/%41PI/v1/scan/example.com", { bucket: "api", advertise: true }],
    ["//API/v1/scan/example.com", { bucket: "api", advertise: true }],
    ["/a2a/v1/tasks", { bucket: "api", advertise: true }],
    ["/a2a/", { bucket: "api", advertise: true }],
    ["/A2A/v1/tasks", { bucket: "api", advertise: true }],
    ["/A2A/v1/tasks;x", { bucket: "api", advertise: true }],
    // The scan start of the web app counts as `POST /api/v1/scan` does (#409).
    ["/internal/web/scans", { bucket: "api", advertise: true }],
    ["/internal/web/scan-page", undefined],
    // The router ignores a trailing slash and the case, and accepts a segment parameter.
    ["/internal/web/scans/", { bucket: "api", advertise: true }],
    ["/Internal/Web/Scans", { bucket: "api", advertise: true }],
    ["/internal/web/scans;x", { bucket: "api", advertise: true }],
    ["/internal/web/scans/abc/state", undefined],
    ["/mcp", { bucket: "mcp", advertise: true }],
    ["/MCP", { bucket: "mcp", advertise: true }],
    ["/MCP/", { bucket: "mcp", advertise: true }],
    ["/mcp;x", { bucket: "mcp", advertise: true }],
    ["/mcp/server-card", undefined],
    ["/.well-known/api-catalog", { bucket: "discovery", advertise: false }],
    ["/.well-known/", { bucket: "discovery", advertise: false }],
    ["/.WELL-KNOWN/api-catalog", { bucket: "discovery", advertise: false }],
    ["/sitemap.xml", { bucket: "discovery", advertise: false }],
    ["/SITEMAP.XML", { bucket: "discovery", advertise: false }],
    ["/sitemap.xml/", { bucket: "discovery", advertise: false }],
    ["/FEED.XML", { bucket: "discovery", advertise: false }],
    ["/og/scan/example.com", { bucket: "api", advertise: false }],
    ["/og/", { bucket: "api", advertise: false }],
    ["/OG/scan/example.com", { bucket: "api", advertise: false }],
    ["/badge/example.com.svg", { bucket: "badge", advertise: false }],
    ["/badge/", { bucket: "badge", advertise: false }],
    ["/BADGE/example.com.svg", { bucket: "badge", advertise: false }],
    ["/favicon/example.com", undefined],
    ["/AGENTS.md", undefined],
    ["/openapi.json", undefined],
    ["/api/v1/scan/x%ZZ", undefined],
    ["/api/v1/scan/x%25%ZZ", undefined],
    ["/api/v1/scan/%FF", undefined],
    ["/api/v2/checkpoints/%FF", { bucket: "api", advertise: true }],
    ["//api/v2/checkpoints/%FF", { bucket: "api", advertise: true }],
    ["/api/v2/checkpoints/%FF/", { bucket: "api", advertise: true }],
    ["/API/v2/checkpoints/%FF", { bucket: "api", advertise: true }],
    ["/api/v2/methodology/%FF", { bucket: "api", advertise: true }],
    ["/api/v2/methodology/%FF/scoring", { bucket: "api", advertise: true }],
    ["/API/v2/methodology/%FF/SCORING/", { bucket: "api", advertise: true }],
    ["//FAVICON/%FF/", undefined],
  ])("%s", (path, expected) => {
    expect(rateRule(path, true)).toEqual(expected);
  });

  it("has no quota for the internal start of a page scan while page scans are off", () => {
    expect(rateRule("/internal/web/page-scans", true)).toEqual({ bucket: "api", advertise: true });
    expect(rateRule("/internal/web/page-scans", false)).toBeUndefined();
    expect(rateRule("/internal/web/scans", false)).toEqual({ bucket: "api", advertise: true });
  });
});

describe("the readiness badge (BadgeSVG)", () => {
  it("renders the same bytes as the Phoenix application", () => {
    expect(rankedBadge(87, "A")).toBe(elixirBadges.ranked);
    expect(neutralBadge("not scanned")).toBe(elixirBadges.notScanned);
    expect(rateLimitedBadge()).toBe(elixirBadges.rateLimited);
  });

  it("escapes the label and the value", () => {
    const svg = renderBadge(`<a&"'>`, "x", "#fff");
    expect(svg).toContain("&lt;a&amp;&quot;&#39;&gt;");
    expect(svg).not.toContain("<a&");
  });

  it("colors a score by the bands of the ranked version (2027-01)", () => {
    expect(rankedBadge(75, "B")).toContain('fill="#0C7B6B"');
    expect(rankedBadge(74, "C")).toContain('fill="#A16207"');
    expect(rankedBadge(60, "C")).toContain('fill="#A16207"');
    expect(rankedBadge(59, "D")).toContain('fill="#C53030"');
  });
});

describe("the Link header (AgentResources.link_header/1)", () => {
  it("lists each resource with a relation in the order of the registry", () => {
    expect(linkHeader("https://isagentready.com")).toBe(
      Arr.join(
        [
          '<https://isagentready.com/.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"',
          '<https://isagentready.com/.well-known/ai-catalog.json>; rel="ai-catalog"; type="application/json"',
          '<https://isagentready.com/openapi.json>; rel="service-desc"; type="application/openapi+json;version=3.0"',
          '<https://isagentready.com/openapi.json>; rel="service-doc"; type="application/openapi+json;version=3.0"',
          '<https://isagentready.com/sitemap.xml>; rel="sitemap"; type="application/xml"',
          '<https://isagentready.com/llms.txt>; rel="describedby"; type="text/plain"',
          '<https://isagentready.com/mcp/server-card>; rel="related"; type="application/mcp-server-card+json"',
          '<https://isagentready.com/.well-known/mcp.json>; rel="related"; type="application/json"',
          '<https://isagentready.com/.well-known/agent-card.json>; rel="related"; type="application/json"',
          '<https://isagentready.com/.well-known/agent-skills/index.json>; rel="related"; type="application/json"',
        ],
        ", ",
      ),
    );
  });
});
