/**
 * Each reason code of the closed list has a message in both locales, and a
 * 4.0 report shows a reason as a message, never as a code or an Elixir term.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import { listedReasonCodes } from "@isagentready/scanner/reason-codes";
import { reasonMessage } from "@isagentready/scanner/reason-messages";
import scannerCatalog from "../../i18n/catalog/scanner.json";
import type { StoredCategory, StoredCheckpoint, StoredScan } from "../src/stored-scan.ts";
import { buildV4 } from "../src/v4.ts";
import { builder, catalog } from "./support/builder.ts";
import { catalogTexts } from "./support/texts.ts";

const texts: ReadonlyMap<string, Readonly<Record<string, ReadonlyArray<string>>>> = new Map(
  Arr.flatMap(scannerCatalog.messages, (message) =>
    message.context === null ? [[message.msgid, message.translations] as const] : [],
  ),
);

/** The Dutch text of a scanner message, or `undefined` when the catalog has no Dutch text. */
const dutch = (msgid: string): string | undefined => {
  const text = texts.get(msgid)?.["nl"]?.[0];
  return text === undefined || text === "" ? undefined : text;
};

const evidenceCategories = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
] as const;

/** A stored scan of 2027-01 where each checkpoint passes, except the given ones. */
const scanWith = (failing: Readonly<Record<string, Partial<StoredCheckpoint>>>): StoredScan => ({
  id: "33333333-3333-4333-8333-333333333333",
  status: "completed",
  overall_score: null,
  letter_grade: null,
  methodology_version: "2027-01",
  completed_at: "2027-01-10T10:00:00.000000Z",
  surface_classification: { surfaces: ["website", "mcp"] },
  categories: Arr.map(evidenceCategories, (name): StoredCategory => ({
    category: name,
    score: 0,
    max_score: 0,
    weight: 0,
    checkpoints: Arr.flatMap(version202701.checkpoints, (rule) =>
      rule.evidence === name
        ? [
            {
              checkpoint_id: rule.id,
              name: rule.id,
              status: "pass",
              score: 10,
              max_score: 10,
              reason_code: null,
              details: "Details.",
              ...failing[rule.id],
            },
          ]
        : [],
    ),
  })),
});

const mcpFailure: Partial<StoredCheckpoint> = {
  status: "fail",
  score: 0,
  reason_code: "mcp_live_invalid_resources_list",
  details:
    "Read-only MCP verification at %{url}; protocol %{protocol_version}; outcome %{skip_reason}. No tools were called.",
  details_bindings: {
    url: "https://example.com/mcp",
    protocol_version: "unknown",
    skip_reason: ":invalid_resources_list",
  },
};

const mcpLive = (locale: "en" | "nl") => {
  const report = Result.getOrThrow(
    buildV4(
      builder,
      { texts: catalogTexts, catalog },
      scanWith({ "4.20": mcpFailure }),
      "example.com",
      { locale },
    ),
  );
  return Option.getOrUndefined(
    Arr.findFirst(
      Arr.flatMap(report.categories, (category) => category.checkpoints),
      (checkpoint) => checkpoint.checkpoint_id === "ia.mcp-live",
    ),
  );
};

const sitemapPartial = (reason: string): Partial<StoredCheckpoint> => ({
  status: "partial",
  score: 5,
  reason_code: "sitemap_integrity_failed",
  details: "Sitemap found at %{url}, but bounded integrity checks failed: %{reason}.",
  details_bindings: { url: "https://example.com/sitemap.xml", reason },
});

const sitemapDetails = (reason: string): string | null | undefined => {
  const report = Result.getOrThrow(
    buildV4(
      builder,
      { texts: catalogTexts, catalog },
      scanWith({ "1.3": sitemapPartial(reason) }),
      "example.com",
      { locale: "en" },
    ),
  );
  return Option.getOrUndefined(
    Arr.findFirst(
      Arr.flatMap(report.categories, (category) => category.checkpoints),
      (checkpoint) => checkpoint.checkpoint_id === "ia.xml-sitemap",
    ),
  )?.details;
};

describe("reason code messages", () => {
  it("gives every listed reason code a message with a Dutch text", () => {
    const missing = Arr.filter([...listedReasonCodes], (code) => {
      const message = reasonMessage(code);
      return (
        message === undefined ||
        !texts.has(message.msgid) ||
        dutch(message.msgid) === undefined ||
        (message.cause !== null &&
          (!texts.has(message.cause) || dutch(message.cause) === undefined))
      );
    });
    expect(missing).toEqual([]);
  });

  it("binds the cause in the family message of both locales", () => {
    const message = reasonMessage("mcp_live_invalid_resources_list");
    expect(message?.msgid).toContain("%{cause}");
    expect(dutch(message?.msgid ?? "")).toContain("%{cause}");
  });

  it("shows the cause of an Elixir reason term as text in the details", () => {
    const en = mcpLive("en");
    expect(en?.details).toBe(
      "Read-only MCP verification at https://example.com/mcp; protocol unknown; outcome the server answered, but its resources list is not valid. No tools were called.",
    );
    expect(mcpLive("nl")?.details).not.toContain(":invalid_resources_list");
  });

  it("writes the reason message into the failure of both locales", () => {
    expect(mcpLive("en")?.failure?.message).toBe(
      "The live MCP check failed: the server answered, but its resources list is not valid.",
    );
    expect(mcpLive("nl")?.failure?.message).toBe(
      "De live MCP-controle is mislukt: de server antwoordde, maar de lijst met resources is ongeldig.",
    );
    expect(mcpLive("en")?.failure?.reason_code).toBe("mcp_live_invalid_resources_list");
  });

  const apiErrors = (locale: "en" | "nl") => {
    const scan: StoredScan = {
      ...scanWith({
        "4.22": {
          status: "fail",
          score: 0,
          reason_code: "api_error_soft_in_api",
          details: "GET %{url} returned HTTP %{http_status}; reason: %{reason}.",
          details_bindings: {
            url: "https://example.com/api/isagentready-missing-tok",
            http_status: "200",
            reason: "soft_404_in_api",
          },
        },
      }),
      surface_classification: { surfaces: ["website", "api"] },
    };
    const report = Result.getOrThrow(
      buildV4(builder, { texts: catalogTexts, catalog }, scan, "example.com", { locale }),
    );
    return Option.getOrUndefined(
      Arr.findFirst(
        Arr.flatMap(report.categories, (category) => category.checkpoints),
        (checkpoint) => checkpoint.checkpoint_id === "ia.api-errors",
      ),
    );
  };

  it("explains the soft 404 of an API in a stored report in both locales", () => {
    const en = apiErrors("en");
    expect(en?.failure?.reason_code).toBe("api_error_soft_in_api");
    expect(en?.failure?.message).toBe(
      "The API error check failed: the API answers an unknown path with a success status.",
    );
    expect(en?.details).toBe(
      "GET https://example.com/api/isagentready-missing-tok returned HTTP 200; reason: the API answers an unknown path with a success status.",
    );
    expect(apiErrors("nl")?.failure?.message).toBe(
      "De controle van de API-foutmeldingen is mislukt: de API beantwoordt een onbekend pad met een successtatus.",
    );
  });

  it("keeps the words of a reason term without a listed cause, without the code syntax", () => {
    expect(sitemapDetails("invalid_lastmod, cross_origin_url")).toBe(
      "Sitemap found at https://example.com/sitemap.xml, but bounded integrity checks failed: invalid lastmod, cross origin url.",
    );
    expect(sitemapDetails("resolver_error::nxdomain")).toContain(
      "failed: resolver error nxdomain.",
    );
    expect(sitemapDetails("timeout")).toContain("failed: the request timed out.");
  });

  const crawlers = (bindings: Readonly<Record<string, string>>, locale: "en" | "nl") => {
    const report = Result.getOrThrow(
      buildV4(
        builder,
        { texts: catalogTexts, catalog },
        scanWith({
          "1.2": {
            status: "fail",
            score: 0,
            reason_code: "ai_crawlers_some_disallowed",
            details:
              "Mixed AI crawler policies. Effective access: %{allowed}. Disallowed: %{disallowed}. Partially restricted (%{restricted_count}): %{restricted}.",
            details_bindings: bindings,
            recommendation:
              "%{disallowed_count} AI crawlers are blocked. Consider allowing them to improve AI discoverability.",
            recommendation_bindings: { disallowed_count: bindings["disallowed_count"] ?? "1" },
          },
        }),
        "example.com",
        { locale },
      ),
    );
    return Option.getOrUndefined(
      Arr.findFirst(
        Arr.flatMap(report.categories, (category) => category.checkpoints),
        (checkpoint) => checkpoint.checkpoint_id === "ia.ai-crawler-directives",
      ),
    );
  };

  it("uses the singular message for one blocked crawler and names the group of all other agents", () => {
    const bindings = {
      allowed: "none",
      disallowed: "Amazonbot",
      disallowed_count: "1",
      restricted_count: "2",
      restricted: "ChatGPT-User, *",
    };
    const en = crawlers(bindings, "en");
    expect(en?.recommendation).toBe(
      "One AI crawler is blocked. Consider allowing it to improve AI discoverability.",
    );
    expect(en?.details).toContain("Partially restricted (2): ChatGPT-User, all other agents.");
    const nl = crawlers(bindings, "nl");
    expect(nl?.recommendation).toMatch(/^Eén AI-crawler is geblokkeerd/u);
    expect(nl?.details).toContain("alle andere agents");
    expect(crawlers({ ...bindings, disallowed_count: "3" }, "en")?.recommendation).toMatch(
      /^3 AI crawlers are blocked/u,
    );
  });

  it("binds the scanned domain into the verify command", () => {
    expect(
      crawlers({ allowed: "none", disallowed: "X", disallowed_count: "1" }, "en")?.verify.command,
    ).toBe("curl -sf https://example.com/robots.txt");
  });
});

describe("site text in the 4.0 report", () => {
  const reportOf = (scan: StoredScan, locale: "en" | "nl" = "en") =>
    Result.getOrThrow(
      buildV4(builder, { texts: catalogTexts, catalog }, scan, "example.com", { locale }),
    );
  const checkpointOf = (scan: StoredScan, id: string, locale: "en" | "nl" = "en") => {
    const report = reportOf(scan, locale);
    return Option.getOrUndefined(
      Arr.findFirst(
        Arr.flatMap([...report.categories, ...report.panels], (section) => section.checkpoints),
        (checkpoint) => checkpoint.checkpoint_id === id,
      ),
    );
  };

  it("fills the bindings of a training exposure check", () => {
    const scan: StoredScan = {
      ...scanWith({}),
      training_exposure: {
        checks: [
          {
            id: "te.2",
            name: "Training crawler blocking",
            status: "partial",
            details:
              "%{blocked_count} of %{total} training crawlers blocked: %{blocked_names}. Still allowed: %{allowed_names}.",
            details_bindings: {
              blocked_count: "2",
              total: "5",
              blocked_names: "GPTBot, CCBot",
              allowed_names: "Bytespider, Google-Extended, ClaudeBot",
            },
          },
        ],
      },
    };
    const details = checkpointOf(scan, "ia.training-crawler-blocking")?.details;
    expect(details).toBe(
      "2 of 5 training crawlers blocked: GPTBot, CCBot. Still allowed: Bytespider, Google-Extended, ClaudeBot.",
    );
    expect(checkpointOf(scan, "ia.training-crawler-blocking", "nl")?.details).not.toContain("%{");
  });

  it("shows the characters of the page title, not its HTML character references", () => {
    const scan = scanWith({
      "3.12": {
        details: 'Descriptive page title found: "%{title}" (%{length} chars).',
        details_bindings: { title: "Homes &amp; Apartments &#8211; Rent", length: "35" },
      },
    });
    expect(checkpointOf(scan, "ia.document-title")?.details).toBe(
      'Descriptive page title found: "Homes & Apartments \u2013 Rent" (35 chars).',
    );
  });

  /** Every string of a value, except the reason codes, which are codes by contract. */
  const strings = (value: unknown, key = ""): ReadonlyArray<string> => {
    if (key === "reason_code") return [];
    if (typeof value === "string") return [value];
    if (Arr.isArray(value)) return Arr.flatMap(value, (item) => strings(item, key));
    return Predicate.isObject(value)
      ? Arr.flatMap(Rec.toEntries(value), ([name, item]) => strings(item, name))
      : [];
  };

  it("keeps the reason terms of the checkers out of every text, also in Dutch", () => {
    for (const locale of ["en", "nl"] as const) {
      const texts = strings(reportOf(scanWith({ "4.20": mcpFailure }), locale));
      expect(Arr.filter(texts, Str.includes("invalid_resources_list"))).toEqual([]);
    }
  });
});
