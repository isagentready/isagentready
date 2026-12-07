/**
 * The discovery documents describe the methodology of every new scan
 * (2027-01): 4 weighted headline categories and the access gate. The
 * categories, weights and stable-core wording of 2026-10-30 must not return.
 */
import { describe, expect, it } from "@effect/vitest";
import { jsonText } from "@isagentready/report/text";
import * as Option from "effect/Option";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import {
  agentCard,
  agentsDirectory,
  agentsMarkdown,
  mcpDocument,
  serverCard,
} from "../src/discovery/documents.ts";
import { siteForHost } from "../src/discovery/sites.ts";
import { scannerSummary, skillMarkdown } from "../src/mcp/agentContract.ts";

const oldFacts =
  /\(30%\)|AI Content Discovery|5 weighted|across 5 categories|stable-core headline/u;

const site = siteForHost("isagentready.com");

const documents: ReadonlyArray<readonly [string, string]> = [
  ["the A2A agent card", jsonText(agentCard(site))],
  ["the agents directory", jsonText(agentsDirectory(site))],
  ["AGENTS.md", agentsMarkdown(site)],
  ["the MCP discovery document", jsonText(mcpDocument(site))],
  ["the MCP scanner summary", scannerSummary()],
  ["the scan-website skill", Option.getOrElse(skillMarkdown("scan-website"), () => "")],
];

describe("the methodology in the discovery documents", () => {
  it.each(documents)("%s names the current methodology", (_name, text) => {
    expect(text).toContain(currentMethodologyVersion);
    expect(text).not.toMatch(oldFacts);
  });

  it("keeps the old methodology out of the MCP server card", () => {
    expect(jsonText(serverCard(site))).not.toMatch(oldFacts);
  });

  it("gives the weights and the gate of 2027-01 in the agent card", () => {
    const text = jsonText(agentCard(site));
    expect(text).toContain("Access and discovery (35%)");
    expect(text).toContain("Readable content (35%)");
    expect(text).toContain("not measurable");
  });
});
