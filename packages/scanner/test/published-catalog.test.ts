/** The catalog of the public surfaces: each definition of `2027-01` names itself in its commands and its rates. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import { catalogVersions, makeCheckpointCatalog } from "../src/checkpoint-catalog.ts";
import { publishedCatalog } from "../src/checkpoint-catalog-2027-01.ts";
import { scannerUserAgent } from "../src/identity.ts";
import { toAggregate } from "../src/checkpoint-catalog/aggregate.ts";

const rates = toAggregate("isagentready.com", "2027-01", { denominator: 1000, rates: {} });

const catalog = publishedCatalog(
  makeCheckpointCatalog({
    host: "isagentready.com",
    aggregate: (id) => ({ ...rates, source_url: id }),
  }),
);

describe("the published catalog of 2027-01", () => {
  it("rescans the checkpoint of the definition", () => {
    for (const definition of catalog.list()) {
      expect(definition.verify.rescan).toBe(
        `isagentready results {domain} --checkpoint ${definition.id}`,
      );
    }
  });

  it("names the skill section of the checkpoint of the definition", () => {
    for (const definition of catalog.list()) {
      expect(definition.fix.skill.anchor).toBe(definition.id);
    }
  });

  it("does not give a new checkpoint the steps of another checkpoint", () => {
    const definitionOf = (id: string) => Result.getOrThrow(catalog.lookup(id));
    const token = definitionOf("ia.ai-training-token");
    expect(token.fix.steps[0]?.code_example).toBe("User-agent: __usage_ai-training\nDisallow: /");
    expect(token.verify.command).toContain("__usage_ai-training");
    expect(definitionOf("ia.training-crawler-blocking").verify.command).not.toContain("__usage");
    expect(definitionOf("ia.agent-auth-metadata").fix.steps[1]?.code_example).toContain("S256");
    expect(definitionOf("ia.semantic-structure").fix.steps[0]?.code_example).toContain("<h1>");
  });

  it("gives the revised checkpoints the conditions of the 2027-01 checkers", () => {
    const definitionOf = (id: string) => Result.getOrThrow(catalog.lookup(id));
    const access = definitionOf("ia.agent-task-access");
    expect(access.expected).not.toContain("CLI");
    expect(
      Arr.join(
        Arr.map(access.fix.steps, (step) => step.code_example ?? ""),
        "",
      ),
    ).toContain('"readOnlyHint": false');
    const openApi = definitionOf("ia.openapi");
    expect(openApi.verify.command).toContain('(.value | type == "object")');
    expect(openApi.fix.steps[0]?.code_example).toContain('"responses"');
    expect(definitionOf("ia.bot-accessibility").verify.command).toContain(
      `-A '${scannerUserAgent}'`,
    );
    const older = Result.getOrThrow(catalog.lookup("ia.bot-accessibility", "2026-10-30"));
    expect(older.verify.command).toContain("GPTBot/1.0");
  });

  it("requests only the scanned site in a verify command, never a URL from a response", () => {
    for (const definition of catalog.list()) {
      const command = definition.verify.command ?? "";
      expect([definition.id, /\$\(|`|\bxargs\b/.test(command)]).toEqual([definition.id, false]);
    }
  });

  it("has a Dutch text for each step", () => {
    for (const definition of catalog.list()) {
      expect([definition.id, definition.i18n.nl.steps.length]).toEqual([
        definition.id,
        definition.fix.steps.length,
      ]);
    }
  });

  it("reads the rates of the id that a benchmark snapshot uses", () => {
    const rowIds = Arr.map(
      catalog.list(),
      (definition) => catalog.aggregate(definition)?.source_url,
    );
    expect(rowIds).toEqual(Arr.map(catalog.list(), (definition) => definition.legacy_id));
    expect(rowIds).toContain("te.7");
  });

  it("keeps the rates of an older definition whose stable id has a new row in 2027-01", () => {
    const rowOf = (version: string): string | undefined =>
      Result.getOrThrow(
        Result.map(
          catalog.lookup("ia.content-usage", version),
          (definition) => catalog.aggregate(definition)?.source_url,
        ),
      );
    expect(rowOf("2026-10-30")).toBe("1.10");
    expect(rowOf("2027-01")).toBe("te.6");
    for (const version of catalogVersions) {
      const older = catalog.list({ version, includeRetired: true });
      expect(Arr.map(older, (definition) => catalog.aggregate(definition)?.source_url)).toEqual(
        Arr.map(older, (definition) => definition.legacy_id),
      );
    }
  });

  it("tells that an older version does not have an id of 2027-01", () => {
    const reasonOf = (id: string, version: string): string | null =>
      Result.match(catalog.lookup(id, version), {
        onFailure: (error) => error.reason,
        onSuccess: () => null,
      });
    expect(reasonOf("ia.semantic-structure", "2026-10-30")).toBe("not_in_version");
    expect(reasonOf("ia.no-such-checkpoint", "2026-10-30")).toBe("not_found");
    expect(reasonOf("ia.semantic-structure", "1999-01")).toBe("unknown_version");
  });
});
