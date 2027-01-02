import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { currentMethodologyVersion } from "../src/current-version.ts";
import { scannerCheckpointIds } from "../src/methodology.ts";
import { checkerRules202701, version202701 } from "../src/methodology-2027-01.ts";
import { checkpointsCorrectedBetween, ruleRevisionOf } from "../src/rule-revisions.ts";

describe("rule revisions", () => {
  it("gives a version without a correction the first revision", () => {
    expect(ruleRevisionOf("2026-10-30")).toBe(1);
    expect(checkpointsCorrectedBetween("2026-10-30", 1, 1).size).toBe(0);
    expect(checkpointsCorrectedBetween(null, 1, 2).size).toBe(0);
  });

  it("gives the corrected checkpoints in both directions, and none for one revision", () => {
    const corrected = checkpointsCorrectedBetween("2027-01", 1, 2);
    expect(corrected.has("4.22")).toBe(true);
    // These read the server card of 4.20 or the WebMCP signal of 4.1.
    expect(Arr.every(["4.4", "4.9", "4.26", "5.11"], (id) => corrected.has(id))).toBe(true);
    expect(corrected.has("5.1")).toBe(false);
    expect(checkpointsCorrectedBetween("2027-01", 2, 1)).toEqual(corrected);
    expect(checkpointsCorrectedBetween("2027-01", 2, 2).size).toBe(0);
    expect([...checkpointsCorrectedBetween("2027-01", 2, 3)]).toEqual(["2.7"]);
    expect([...checkpointsCorrectedBetween("2027-01", 3, 4)]).toEqual([
      "4.17",
      "4.19",
      "4.23",
      "5.7",
      "ia.agent-auth-metadata",
    ]);
    expect([...checkpointsCorrectedBetween("2027-01", 4, 5)]).toEqual([
      "4.18",
      "4.20",
      "4.24",
      "4.25",
      "4.26",
      "4.29",
      "ia.agent-auth-metadata",
    ]);
    expect([...checkpointsCorrectedBetween("2027-01", 5, 6)]).toEqual(["3.13"]);
    expect([...checkpointsCorrectedBetween("2027-01", 6, 7)]).toEqual([
      "4.1",
      "4.9",
      "5.10",
      "5.11",
    ]);
    expect([...checkpointsCorrectedBetween("2027-01", 7, 8)]).toEqual(["1.3"]);
    expect([...checkpointsCorrectedBetween("2027-01", 8, 9)]).toEqual(["1.1", "1.2"]);
    expect([...checkpointsCorrectedBetween("2027-01", 9, 10)]).toEqual([
      "1.5",
      "2.3",
      "2.4",
      "2.6",
      "2.7",
      "2.8",
      "ia.site-identity-schema",
    ]);
    expect([...checkpointsCorrectedBetween("2027-01", 10, 11)]).toEqual([
      "1.1",
      "1.2",
      "1.3",
      "1.4",
      "1.5",
      "1.6",
      "1.7",
      "1.8",
      "1.9",
      "1.13",
      "1.14",
      "1.15",
      "5.7",
      "ia.agent-auth-metadata",
    ]);
    expect([...checkpointsCorrectedBetween("2027-01", 11, 12)]).toEqual([
      "1.2",
      "1.3",
      "1.13",
      "4.5",
      "5.7",
    ]);
    expect([...checkpointsCorrectedBetween("2027-01", 12, 13)]).toEqual(["4.19"]);
    expect(checkpointsCorrectedBetween("2027-01", 1, 1).size).toBe(0);
    expect(checkpointsCorrectedBetween("2027-01", undefined, undefined).size).toBe(0);
  });

  it("names only checkpoints that the scanner knows", () => {
    const known = new Set([
      ...scannerCheckpointIds(),
      ...Arr.map(version202701.checkpoints, ({ id }) => id),
    ]);
    const corrected = checkpointsCorrectedBetween("2027-01", 1, ruleRevisionOf("2027-01"));
    expect(Arr.filter([...corrected], (id) => !known.has(id))).toEqual([]);
  });

  // A change of the rules of a released version needs an entry in `rule-revisions.ts`.
  // Without it, monitoring reports the new result as a regression of the site.
  // Add the entry first. Then change the rules and the revision here.
  it("has the rules of the current revision", () => {
    expect(ruleRevisionOf(currentMethodologyVersion)).toBe(13);
    expect(checkerRules202701).toMatchInlineSnapshot(`
      {
        "ap2Extension": "capabilities",
        "authMetadata": "merged",
        "botAccess": "gate",
        "crawlerPaths": "linked_paths",
        "discoveryOrigin": "homepage",
        "errorProbeBase": "api_paths",
        "evidenceTexts": "plain",
        "faqAnswers": "own_question",
        "faqMatch": "items",
        "mcpCardAuth": "known_scheme",
        "mcpDiscovery": "catalog",
        "openApiDiscovery": "api_catalog",
        "openApiWithoutOperations": "partial",
        "pageMetadata": "document",
        "pageSurface": "schema_first",
        "probeTimeout": "not_measured",
        "protocolBudgets": "fixed",
        "retired": [
          "1.10",
          "1.11",
          "1.12",
          "4.6",
          "te.1",
          "te.5",
        ],
        "robotsEvidence": "policy_groups",
        "robotsTxt": "rfc9309",
        "scriptUrls": "document",
        "semanticStructure": "merged",
        "semanticsReading": "document",
        "siteIdentity": "merged",
        "sitemap": "protocol",
        "soft404": "retry",
        "surfaces": "advertised",
        "taskAccessWithoutSurface": "skip",
        "trustPages": "own_deadline",
        "usagePreferences": "usage_preferences",
        "version": "2027-01",
        "webMcpExecute": "property_or_method",
        "webMcpLabels": "explainer",
        "webMcpScope": "webmcp_signal",
      }
    `);
  });
});
