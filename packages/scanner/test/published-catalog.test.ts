/** The catalog of the public surfaces: each definition of `2027-01` names itself in its commands and its rates. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { makeCheckpointCatalog } from "../src/checkpoint-catalog.ts";
import { publishedCatalog } from "../src/checkpoint-catalog-2027-01.ts";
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

  it("reads the rates of the id that a benchmark snapshot uses", () => {
    const rowIds = Arr.map(
      catalog.list(),
      (definition) => catalog.aggregate(definition.id)?.source_url,
    );
    expect(rowIds).toEqual(Arr.map(catalog.list(), (definition) => definition.legacy_id));
    expect(catalog.aggregate("ia.ai-training-token")?.source_url).toBe("te.7");
    expect(catalog.aggregate("ia.json-ld")?.source_url).toBe("2.1");
  });
});
