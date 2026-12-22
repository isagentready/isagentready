/**
 * The rules of `causes.ts` on synthetic results. Each rule explains only the
 * difference that its note names. Any other difference stays unclassified,
 * so a defect of the port cannot hide under a cause.
 */
import type { JsonValue } from "@isagentready/scanner/json";
import { describe, expect, it } from "@effect/vitest";
import { limitCheckpoint } from "@isagentready/scanner/site-values";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { classify } from "../src/causes.ts";
import { compareResults } from "../src/compare.ts";

type Fields = { readonly [key: string]: JsonValue };

const checkpoint = (id: string, fields: Fields = {}): JsonValue => ({
  id,
  name: "n",
  status: "pass",
  score: 10,
  max_score: 10,
  details: "d",
  ...fields,
});

const result = (checkpoints: ReadonlyArray<JsonValue>, top: Fields = {}): JsonValue => ({
  overall_score: 80,
  ...top,
  categories: [{ category: "c", score: 1, checkpoints: [...checkpoints] }],
});

const timeoutCheckpoint = (id: string): JsonValue =>
  checkpoint(id, {
    name: "Endpoint check timed out",
    status: "fail",
    score: 0,
    reason_code: "check_timed_out",
    details: "Request timed out - the site may be blocking automated access.",
  });

/** The cause of each difference, as `path -> cause`. */
const causes = (
  elixir: JsonValue,
  port: JsonValue,
  replay: { readonly misses?: number; readonly stalled?: number } = {},
): ReadonlyArray<string> =>
  Arr.map(
    classify(compareResults(elixir, port), {
      misses: replay.misses ?? 0,
      stalled: replay.stalled ?? 0,
      elixir,
      port,
    }),
    (item) => `${item.id ?? item.scope} ${item.path || item.field} -> ${item.cause}`,
  );

describe("timing", () => {
  it("does not read a timeout checkpoint of the port alone as timing", () => {
    expect(
      causes(result([checkpoint("1.13", { status: "skip" })]), result([timeoutCheckpoint("1.13")])),
    ).not.toContainEqual(expect.stringContaining("-> timing"));
  });

  it("reads a timeout checkpoint of the port as timing when the replay stalled a call", () => {
    expect(
      causes(
        result([checkpoint("1.13", { status: "skip" })]),
        result([timeoutCheckpoint("1.13")]),
        {
          stalled: 1,
        },
      ),
    ).toContain("1.13 status -> timing");
  });

  it("reads a timeout of the recorded scan as timing", () => {
    expect(
      causes(
        result([timeoutCheckpoint("1.4"), checkpoint("1.5")]),
        result([timeoutCheckpoint("1.4"), checkpoint("1.5", { status: "fail" })]),
      ),
    ).toContain("1.5 status -> timing");
  });

  it("does not read a call that the recording does not hold as a cause", () => {
    expect(
      causes(result([checkpoint("2.1")]), result([checkpoint("2.1", { status: "fail" })]), {
        misses: 1,
      }),
    ).toContain("2.1 status -> unclassified");
  });
});

describe("deliberate corrections", () => {
  it("explains the error code of an MCP server in a 4.20 reason", () => {
    expect(
      causes(
        result([
          checkpoint("4.20", { evidence: { skip_reason: "{:modern_discovery_error, -32602}" } }),
        ]),
        result([checkpoint("4.20", { evidence: { skip_reason: ":modern_discovery_error" } })]),
      ),
    ).toEqual(["4.20 evidence.skip_reason -> deliberate correction"]);
  });

  it("does not explain another 4.20 reason", () => {
    expect(
      causes(
        result([
          checkpoint("4.20", { evidence: { skip_reason: "{:authentication_required, 401}" } }),
        ]),
        result([checkpoint("4.20", { evidence: { skip_reason: ":invalid_tools_list" } })]),
      ),
    ).toEqual(["4.20 evidence.skip_reason -> unclassified"]);
  });

  it("explains a value that the size limits cut", () => {
    const observed: JsonValue = {
      types: Arr.makeBy(80, (index) => `Type${index}`),
      text: Str.repeat("x", 5_000),
    };
    const cut = limitCheckpoint({ observed }).observed ?? null;
    const found = causes(
      result([checkpoint("2.3", { observed })]),
      result([checkpoint("2.3", { observed: cut })]),
    );
    expect(found.length).toBeGreaterThan(0);
    expect(Arr.every(found, (item) => Str.endsWith(item, "-> deliberate correction"))).toBe(true);
  });

  it("does not explain a change next to a cut value", () => {
    expect(
      causes(
        result([checkpoint("2.3", { observed: { types: ["Product", "Offer"] } })]),
        result([checkpoint("2.3", { observed: { types: ["Article", "x…[truncated]"] } })]),
      ),
    ).toEqual(["2.3 observed.types -> unclassified"]);
  });
});

describe("representation", () => {
  it("explains a text length that differs by one character", () => {
    expect(
      causes(
        result([checkpoint("4.30", { observed: { pages: [{ text_length: 1904, headings: 6 }] } })]),
        result([checkpoint("4.30", { observed: { pages: [{ text_length: 1905, headings: 6 }] } })]),
      ),
    ).toEqual(["4.30 observed.pages -> representation"]);
  });

  it("explains a character count in a text", () => {
    expect(
      causes(
        result([checkpoint("2.9", { details_bindings: { pages: "about (ok, 7642 chars)" } })]),
        result([checkpoint("2.9", { details_bindings: { pages: "about (ok, 7643 chars)" } })]),
      ),
    ).toEqual(["2.9 details_bindings.pages -> representation"]);
  });

  it("does not explain another number next to a text length", () => {
    expect(
      causes(
        result([
          checkpoint("4.30", {
            observed: { pages: [{ text_length: 1904, headings: 6, http_status: 200 }] },
          }),
        ]),
        result([
          checkpoint("4.30", {
            observed: { pages: [{ text_length: 1905, headings: 7, http_status: 201 }] },
          }),
        ]),
      ),
    ).toEqual(["4.30 observed.pages -> unclassified"]);
  });
});

describe("html parser", () => {
  it("explains one or two links more in the browser tree", () => {
    expect(
      causes(
        result([checkpoint("3.7", { observed: { links: 50 } })]),
        result([checkpoint("3.7", { observed: { links: 51 } })]),
      ),
    ).toEqual(["3.7 observed.links -> html parser"]);
  });

  it("does not explain fewer links", () => {
    expect(
      causes(
        result([checkpoint("3.7", { observed: { links: 50 } })]),
        result([checkpoint("3.7", { observed: { links: 48 } })]),
      ),
    ).toEqual(["3.7 observed.links -> unclassified"]);
  });
});

describe("follows", () => {
  it("reads a score as following from a status difference", () => {
    expect(
      causes(
        result([timeoutCheckpoint("1.4"), checkpoint("1.5")]),
        result([timeoutCheckpoint("1.4"), checkpoint("1.5", { status: "fail", score: 0 })], {
          overall_score: 70,
        }),
      ),
    ).toContain("overall_score value -> follows");
  });

  it("reads a score as following from a checkpoint that only one scan has", () => {
    expect(
      causes(
        result([timeoutCheckpoint("1.4")]),
        result([timeoutCheckpoint("1.4"), checkpoint("1.5")], { overall_score: 90 }),
      ),
    ).toContain("overall_score value -> follows");
  });

  it("does not read a score as following from a text length", () => {
    expect(
      causes(
        result([checkpoint("3.1", { observed: { text_length: 1000 } })]),
        result([checkpoint("3.1", { observed: { text_length: 1001 } })], { overall_score: 40 }),
      ),
    ).toContain("overall_score value -> unclassified");
  });
});

describe("advice updates", () => {
  const references = (title: string, url: string): Fields => ({ references: [{ title, url }] });

  it("reads a recorded advice text that a standards review changed as a deliberate correction", () => {
    expect(
      causes(
        result([
          checkpoint(
            "1.2",
            references(
              "OpenAI GPTBot documentation",
              "https://platform.openai.com/docs/bots/gptbot",
            ),
          ),
        ]),
        result([
          checkpoint(
            "1.2",
            references(
              "OpenAI crawlers and user agents",
              "https://developers.openai.com/api/docs/bots",
            ),
          ),
        ]),
      ),
    ).toEqual(["1.2 references -> deliberate correction"]);
  });

  it("reads the changed DNS-AID, Skills and MCP texts as deliberate corrections", () => {
    const dnsAid = (text: string): string =>
      `Publish an SVCB record under \`_index._agents.%{zone}\` ${text} An index TXT fallback may coexist with a direct SVCB record.`;
    const skills = (schema: string): string =>
      `Agent Skills index at %{url} has %{total} v0.2.0-shaped skill(s) but no top-level $schema. Add the canonical $schema (${schema}) for full credit.`;
    expect(
      causes(
        result([
          checkpoint("1.14", {
            recommendation: dnsAid(
              "for your agent index. Add `_mcp._agents.%{zone}` and `_a2a._agents.%{zone}` only for protocols you serve.",
            ),
          }),
          checkpoint("4.11", {
            details: skills("cloudflare/agent-skills-discovery-rfc index.schema.json"),
          }),
          checkpoint("4.18", {
            recommendation:
              "Publish a SEP-1649 style server card with serverInfo.name/version, transport.type, transport.endpoint, capabilities, auth metadata, and a short description or usage instructions.",
          }),
        ]),
        result([
          checkpoint("1.14", {
            recommendation: dnsAid(
              "that points to the registry of your agents, for example your AI Catalog.",
            ),
          }),
          checkpoint("4.11", {
            details: skills("https://schemas.agentskills.io/discovery/0.2.0/schema.json"),
          }),
          checkpoint("4.18", {
            recommendation:
              "Publish an SEP-2127 server card with name, version, description and remotes. This checkpoint also reads capabilities and auth metadata, which SEP-2127 does not define.",
          }),
        ]),
      ),
    ).toEqual([
      "1.14 recommendation -> deliberate correction",
      "4.11 details -> deliberate correction",
      "4.18 recommendation -> deliberate correction",
    ]);
  });

  it("leaves another change of the same field unclassified", () => {
    expect(
      causes(
        result([checkpoint("1.2", references("OpenAI GPTBot documentation", "https://a.test"))]),
        result([
          checkpoint("1.2", references("OpenAI crawlers and user agents", "https://b.test")),
        ]),
      ),
    ).toEqual(["1.2 references -> unclassified"]);
  });
});
