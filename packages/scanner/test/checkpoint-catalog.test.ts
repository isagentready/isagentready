/**
 * Port of `test/isagentready/scanning/checkpoint_catalog_test.exs`, the
 * aggregate cases of `checkpoint_catalog/aggregate_test.exs` and the catalog
 * part of `scan_checkpoint_reason_test.exs`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import {
  arPractices,
  arSpecVersion,
  arStrengthsOf,
  catalogVersions,
  changelog,
  type CheckpointCatalog,
  loadCatalogData,
  localize,
  makeCheckpointCatalog,
  rawDefinitions,
  shippedCatalogData,
  stableId,
} from "../src/checkpoint-catalog.ts";
import {
  type Aggregate,
  AggregateLoadFailed,
  type AggregateRows,
  aggregateRows,
  errorTtlMillis,
  makeAggregateCache,
  minApplicable,
  ttlMillis,
} from "../src/checkpoint-catalog/aggregate.ts";
import { arPracticesFile, checkpointFiles, versionFiles } from "../src/checkpoint-catalog/data.ts";
import { type Definition, localizeDefinition } from "../src/checkpoint-catalog/definition.ts";
import {
  type DataFile,
  isWriteCommand,
  loadCheckpoints,
  loadVersions,
} from "../src/checkpoint-catalog/loader.ts";
import { decodeJson, type JsonValue } from "../src/json.ts";
import {
  checkpoints,
  methodologyVersion,
  retiredCheckpointIds,
  supportedVersions,
  updatesBetween,
} from "../src/methodology.ts";

const host = "isagentready.test";
const catalog: CheckpointCatalog = makeCheckpointCatalog({ host });
const coverageIds = ["1.15", "4.25", "4.26", "4.27", "4.28", "4.29", "4.30"];
const trainingExposureIds = ["te.1", "te.2", "te.3", "te.4", "te.5"];
const maturityStrength: Readonly<Record<string, string>> = {
  essential: "MUST",
  recommended: "SHOULD",
  emerging: "MAY",
};
const strengthRank: Readonly<Record<string, number>> = { MUST: 3, SHOULD: 2, MAY: 1 };
const longDash = String.fromCodePoint(0x2014);

const allDefinitions = (): ReadonlyArray<Definition> => catalog.list({ includeRetired: true });

const definitionOf = (id: string, version?: string): Definition =>
  Result.getOrThrow(catalog.lookup(id, version));

const dataPrefix = "../../../priv/methodology/";

/** The text of each data file on disk, by path. Vite reads the folder when the test loads. */
const dataTexts = import.meta.glob<string>("../../../priv/methodology/**/*.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

const textOf = (relative: string): string => dataTexts[`${dataPrefix}${relative}`] ?? "";

const readDataFile = (relative: string): JsonValue =>
  Result.getOrThrow(decodeJson(textOf(relative)));

const objectOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Arr.isArray(value) ? { ...value } : {};

const listOf = (value: unknown): ReadonlyArray<unknown> => (Arr.isArray(value) ? value : []);

/** A changed copy of a data file (`write_copy!/3`). */
const changedCopy = (
  relative: string,
  change: (data: Record<string, unknown>) => Record<string, unknown>,
): DataFile => ({ path: relative, data: change(objectOf(readDataFile(relative))) });

const failureMessage = (outcome: Result.Result<unknown, { readonly message: string }>): string =>
  Result.isFailure(outcome) ? outcome.failure.message : "";

describe("data files", () => {
  it("load and pass every loader rule", () => {
    expect(Result.isSuccess(shippedCatalogData)).toBe(true);
  });

  it("list every file on disk, so a new file cannot be missed", () => {
    const onDisk = (folder: string): ReadonlyArray<string> =>
      Arr.sort(
        Arr.flatMap(Rec.keys(dataTexts), (path) => {
          const relative = Str.slice(path, dataPrefix.length);
          return Str.startsWith(`${folder}/`)(relative) ? [relative] : [];
        }),
        Order.String,
      );
    expect(Arr.map(checkpointFiles, (file) => file.path)).toEqual(onDisk("checkpoints"));
    expect(Arr.map(versionFiles, (file) => file.path)).toEqual(onDisk("versions"));
  });

  it("import the content of each file at its own path", () => {
    for (const file of [...checkpointFiles, ...versionFiles, arPracticesFile]) {
      expect(file.data).toEqual(readDataFile(file.path));
    }
  });
});

describe("file coverage", () => {
  it("every registry checkpoint and every retired checkpoint has exactly one file", () => {
    const registry = new Set(
      Arr.filter([...checkpoints().keys()], (id) => !Str.endsWith(id, ".error")),
    );
    const catalogIds = Arr.filter(
      Arr.map(rawDefinitions(), (definition) => definition.legacy_id),
      (id) => !trainingExposureIds.includes(id),
    );
    expect(new Set(catalogIds).size).toBe(catalogIds.length);
    expect(new Set(catalogIds)).toEqual(registry);
    for (const retired of retiredCheckpointIds()) {
      expect(typeof definitionOf(retired).lifecycle.retired).toBe("string");
    }
  });

  it("training exposure checks have files and never score", () => {
    for (const id of trainingExposureIds) {
      const definition = definitionOf(id);
      expect(definition.category).toBe("training_exposure");
      expect(definition.strength).toBeNull();
      expect(definition.score_role).toBe("informational");
      expect(definition.evidence_tier).toBeNull();
      expect(definition.applicability).toEqual({
        mode: "always",
        surfaces: ["website"],
        condition: null,
      });
    }
  });

  it("version notes cover every supported methodology version", () => {
    expect([...catalogVersions].sort()).toEqual([...supportedVersions].sort());
  });

  it("version notes match the Methodology update log", () => {
    const versions = [...catalogVersions].sort();
    const legacy = (id: string): string => definitionOf(id).legacy_id;
    for (const [index, from] of versions.entries()) {
      const to = versions[index + 1];
      if (to === undefined) {
        continue;
      }
      const expected = updatesBetween(from, to);
      const entries = Arr.filter(changelog(), (entry) => entry.version === to);
      expect(entries.length).toBe(1);
      const [entry] = entries;
      expect(Arr.map(entry?.introduced ?? [], legacy)).toEqual(expected.introduced);
      expect(Arr.map(entry?.revised ?? [], legacy)).toEqual(expected.revised);
      expect(Arr.map(entry?.retired ?? [], legacy)).toEqual(expected.retired);
    }
  });
});

describe("contract rules", () => {
  it("strength follows the rule: full AR mapping uses the AR strength, else maturity", () => {
    const strengths = new Map(
      Arr.map(arPractices(), (practice) => [practice.id, practice.strength] as const),
    );
    const strongest = (ids: ReadonlyArray<string>): string =>
      Arr.reduce(ids, "", (best: string, id) => {
        const strength = strengths.get(id) ?? "";
        return (strengthRank[strength] ?? 0) > (strengthRank[best] ?? 0) ? strength : best;
      });
    for (const definition of allDefinitions()) {
      const expected =
        definition.category === "training_exposure"
          ? null
          : definition.ar_mapping === "full"
            ? strongest(definition.ar_practice_ids)
            : (maturityStrength[definition.maturity ?? ""] ?? null);
      expect(definition.strength, definition.id).toBe(expected);
    }
  });

  it("ar_mapping none implies empty ar_practice_ids", () => {
    for (const definition of allDefinitions()) {
      expect(definition.ar_practice_ids.length === 0, definition.id).toBe(
        definition.ar_mapping === "none",
      );
    }
  });

  it("every verify command is a read-only curl command", () => {
    for (const { verify, id } of allDefinitions()) {
      if (verify.command === null) {
        continue;
      }
      expect(Str.startsWith(verify.command, "curl"), id).toBe(true);
      expect(Str.includes(verify.command, "-X POST"), id).toBe(false);
      expect(Str.includes(verify.command, "--data"), id).toBe(false);
      expect(Arr.contains(Str.split(verify.command, /\s+/), "-d"), id).toBe(false);
      expect(isWriteCommand(verify.command), id).toBe(false);
    }
  });

  it("the read-only guard blocks every way to send a body or a write method", () => {
    for (const command of [
      "curl -d x https://example.com",
      "curl -sd x https://example.com",
      "curl --data-raw x https://example.com",
      "curl -F a=b https://example.com",
      "curl --form a=b https://example.com",
      "curl -T file https://example.com",
      "curl --upload-file file https://example.com",
      "curl --json {} https://example.com",
      "curl -X POST https://example.com",
      "curl -sXPUT https://example.com",
      "curl --request delete https://example.com",
      "curl --request=PATCH https://example.com",
    ]) {
      expect(isWriteCommand(command), command).toBe(true);
    }
    for (const command of [
      "curl -sI https://example.com",
      "curl -sSL -H 'Accept: text/markdown' https://example.com | jq .",
      "curl -X GET https://example.com",
      "curl -sD - -o /dev/null https://example.com",
    ]) {
      expect(isWriteCommand(command), command).toBe(false);
    }
  });

  it("every definition has a rescan command and the definition fields", () => {
    for (const definition of allDefinitions()) {
      expect(definition.verify.rescan).toBe(
        `isagentready results {domain} --checkpoint ${definition.id}`,
      );
      expect(["find", "read", "act"]).toContain(definition.stage);
      expect(["measured_study", "scanner_data", "recommendation"]).toContain(
        definition.evidence_type,
      );
      expect(definition.id).toMatch(/^ia\.[a-z0-9-]+$/);
      expect(definition.detail_url).toBe(
        `https://${host}/en/methodology/checkpoints/${definition.id}`,
      );
      expect(definition.methodology_version).toBe(methodologyVersion);
      expect(typeof definition.applicability).toBe("object");
      expect(definition.i18n.nl.steps.length).toBe(definition.fix.steps.length);
    }
  });

  it("no text in the catalog contains a long dash", () => {
    for (const file of [...checkpointFiles, ...versionFiles, arPracticesFile]) {
      expect(Str.includes(textOf(file.path), longDash), file.path).toBe(false);
    }
  });

  it("sets the strength source and the AR strengths of each definition", () => {
    const robots = definitionOf("1.1");
    expect(robots.strength_source).toBe("agentready");
    expect(robots.ar_strengths).toEqual(arStrengthsOf(robots.ar_practice_ids));
    expect(definitionOf("te.1").strength_source).toBeNull();
    const policy = Arr.findFirst(
      allDefinitions(),
      (definition) => definition.ar_mapping !== "full" && definition.strength !== null,
    );
    expect(policy._tag === "Some" ? policy.value.strength_source : null).toBe(
      "isagentready_policy",
    );
    expect(arStrengthsOf(["AR-FIND-01", "AR-NOPE"])).toEqual({ "AR-FIND-01": "MUST" });
  });
});

describe("AR practices", () => {
  it("list the 24 practices of the agentready.org spec", () => {
    const practices = arPractices();
    expect(practices.length).toBe(24);
    expect(arSpecVersion()).toBe("2.0");
    expect(
      Arr.every(practices, (practice) => ["find", "read", "act"].includes(practice.stage)),
    ).toBe(true);
  });

  it("list only existing stable ids", () => {
    const existing = new Set(Arr.map(rawDefinitions(), (definition) => definition.id));
    const raw = objectOf(readDataFile("ar_practices.json"));
    const practices = listOf(raw["practices"]);
    for (const practice of practices) {
      const ids = objectOf(practice)["checkpoint_ids"];
      for (const id of listOf(ids)) {
        expect(typeof id === "string" && existing.has(id)).toBe(true);
      }
    }
    for (const practice of arPractices()) {
      for (const id of practice.checkpoint_ids) {
        expect(existing.has(id)).toBe(true);
      }
      expect([...practice.checkpoint_ids]).toEqual([...new Set(practice.checkpoint_ids)].sort());
    }
  });

  it("AR-READ-06 lists the well-known discovery checkpoints", () => {
    const practice = Arr.findFirst(arPractices(), (candidate) => candidate.id === "AR-READ-06");
    for (const legacy of ["4.3", "4.10", "4.14", "4.15"]) {
      expect(practice._tag === "Some" ? practice.value.checkpoint_ids : []).toContain(
        stableId(legacy),
      );
    }
  });
});

describe("coverage checkpoints", () => {
  it("the 2026-10-22 checks have definitions and came in with that version", () => {
    for (const legacy of coverageIds) {
      const definition = definitionOf(legacy);
      expect(definition.lifecycle.introduced).toBe("2026-10-22");
      expect(definition.ar_mapping).toBe("full");
      expect(["bonus", "informational"]).toContain(definition.score_role);
      expect(catalog.definition(legacy, "2026-09-02")).toBeNull();
    }
  });

  it("every AR practice now lists at least one checkpoint", () => {
    for (const practice of arPractices()) {
      expect(practice.checkpoint_ids.length, practice.id).toBeGreaterThan(0);
    }
  });
});

describe("list/1", () => {
  it("returns active definitions of the current version by default", () => {
    const ids = Arr.map(catalog.list(), (definition) => definition.legacy_id);
    expect(ids).not.toContain("4.2");
    expect(ids).not.toContain("2.5");
    expect(ids).toContain("4.3");
  });

  it("sorts by category and checkpoint number, with training exposure last", () => {
    const ids = Arr.map(catalog.list(), (definition) => definition.legacy_id);
    expect(ids.slice(0, 11)).toEqual([
      "1.1",
      "1.2",
      "1.3",
      "1.4",
      "1.5",
      "1.6",
      "1.7",
      "1.8",
      "1.9",
      "1.10",
      "1.11",
    ]);
    expect(ids.slice(-5)).toEqual(trainingExposureIds);
  });

  it("filters by stage, strength, category and AR practice", () => {
    const actMust = catalog.list({ stage: "act", strength: "MUST" });
    expect(actMust.length).toBeGreaterThan(0);
    expect(
      Arr.every(
        actMust,
        (definition) => definition.stage === "act" && definition.strength === "MUST",
      ),
    ).toBe(true);
    const security = catalog.list({ category: "security" });
    expect(security.length).toBeGreaterThan(0);
    expect(Arr.every(security, (definition) => definition.category === "security")).toBe(true);
    expect(Arr.map(catalog.list({ ar: "AR-ACT-02" }), (definition) => definition.id)).toContain(
      "ia.openapi",
    );
    expect(catalog.list({ stage: null, category: null }).length).toBe(catalog.list().length);
  });

  it("older versions list the checkpoints that were active then", () => {
    const ids = Arr.map(
      catalog.list({ version: "2026-08-24" }),
      (definition) => definition.legacy_id,
    );
    expect(ids).toContain("4.2");
    expect(ids).not.toContain("1.13");
    expect(catalog.list({ version: "1999-01-01" })).toEqual([]);
  });

  it("include_retired lists the retired checkpoints", () => {
    const ids = Arr.map(
      catalog.list({ includeRetired: true }),
      (definition) => definition.legacy_id,
    );
    for (const id of retiredCheckpointIds()) {
      expect(ids).toContain(id);
    }
  });
});

describe("fetch/2", () => {
  it("resolves the stable id and the legacy id to the same definition", () => {
    const byLegacy = definitionOf("4.3");
    const byStable = definitionOf("ia.a2a-agent-card");
    expect(byLegacy).toEqual(byStable);
    expect(byStable.legacy_id).toBe("4.3");
    expect(stableId("4.3")).toBe("ia.a2a-agent-card");
    expect(stableId("nope")).toBeNull();
    expect(stableId(4.3)).toBeNull();
  });

  it("returns errors for unknown ids and versions", () => {
    const reason = (outcome: ReturnType<CheckpointCatalog["lookup"]>): string | undefined =>
      Result.isFailure(outcome) ? outcome.failure.reason : undefined;
    expect(reason(catalog.lookup("ia.nope"))).toBe("not_found");
    expect(reason(catalog.lookup("1.error"))).toBe("not_found");
    expect(reason(catalog.lookup("4.3", "1999-01-01"))).toBe("unknown_version");
    expect(catalog.definition("ia.nope")).toBeNull();
  });

  it("rejects a checkpoint for a version before it came in", () => {
    const introduced = definitionOf("1.13").lifecycle.introduced;
    const older = Arr.findFirst([...catalogVersions].sort(), (version) => version < introduced);
    const olderVersion = older._tag === "Some" ? older.value : "";
    const outcome = catalog.lookup("1.13", olderVersion);
    expect(Result.isFailure(outcome) && outcome.failure.reason).toBe("not_in_version");
    expect(catalog.definition("1.13", olderVersion)).toBeNull();
    expect(Result.isSuccess(catalog.lookup("1.13", introduced))).toBe(true);
  });

  it("still resolves a retired checkpoint for a later version", () => {
    expect(typeof definitionOf("2.5").lifecycle.retired).toBe("string");
  });

  it("merges the version scoring metadata", () => {
    const current = definitionOf("5.7");
    const old = definitionOf("5.7", "2026-08-29");
    expect(current.score_role).toBe("bonus");
    expect(old.score_role).toBe("core");
    expect(old.methodology_version).toBe("2026-08-29");
  });
});

describe("result/2", () => {
  it("adds the outcome and a failure for a failing checkpoint", () => {
    const outcome = catalog.result(
      {
        checkpoint_id: "4.3",
        name: "A2A Agent Card",
        status: "fail",
        score: 0,
        max_score: 25,
        details: "No agent card found (HTTP %{status}).",
        details_bindings: { status: "404" },
      },
      methodologyVersion,
    );
    expect(outcome?.id).toBe("ia.a2a-agent-card");
    expect(outcome?.status).toBe("fail");
    expect(outcome?.applicable).toBe(true);
    expect(outcome?.failure?.reason_code).toBe("unspecified");
    expect(outcome?.failure?.observed).toEqual({});
    expect(outcome?.failure?.message).toBe("No agent card found (HTTP 404).");
    expect(outcome?.failure?.expected).toContain("name");
  });

  it("keeps the score and the maximum score of the checkpoint", () => {
    const outcome = catalog.result(
      { checkpoint_id: "4.3", status: "partial", score: 10, max_score: 25 },
      methodologyVersion,
    );
    expect(outcome).toMatchObject({
      status: "partial",
      score: 10,
      max_score: 25,
      applicable: true,
    });
  });

  it("uses reason_code and observed when the checker sets them", () => {
    const outcome = catalog.result({
      checkpoint_id: "1.1",
      status: "partial",
      score: 5,
      max_score: 15,
      reason_code: "robots_no_groups",
      observed: { http_status: 200 },
    });
    expect(outcome?.failure?.reason_code).toBe("robots_no_groups");
    expect(outcome?.failure?.observed).toEqual({ http_status: 200 });
    expect(outcome?.failure?.message).toBeNull();
  });

  it("has no failure for pass and skip", () => {
    for (const status of ["pass", "skip"]) {
      const outcome = catalog.result({ id: "1.1", status, score: 0, max_score: 0 });
      expect(outcome?.failure).toBeNull();
      expect(outcome?.applicable).toBe(false);
    }
  });

  it("reads a missing status as skip and keeps the score fields", () => {
    const outcome = catalog.result({ id: "1.1", score: null, max_score: 5, priority: "high" });
    expect(outcome?.status).toBe("skip");
    expect(outcome?.score).toBe(0);
    expect(outcome?.priority).toBe("high");
    expect(outcome?.score_impact).toBeNull();
  });

  it("returns null for a diagnostic checkpoint", () => {
    expect(catalog.result({ id: "1.error", status: "fail" })).toBeNull();
    expect(catalog.result({ status: "fail" })).toBeNull();
    expect(catalog.result(null)).toBeNull();
  });

  it("keeps the reason code and the observed values of a stored checkpoint", () => {
    const outcome = catalog.result({
      id: "1.1",
      status: "fail",
      score: 0,
      max_score: 15,
      details: "robots.txt returned HTTP %{status}.",
      details_bindings: { status: "404" },
      reason_code: "robots_txt_missing",
      observed: { http_status: 404 },
    });
    expect(outcome?.failure?.reason_code).toBe("robots_txt_missing");
    expect(outcome?.failure?.observed).toEqual({ http_status: 404 });
    expect(outcome?.failure?.message).toBe("robots.txt returned HTTP 404.");
  });

  it("never reads a binding value as a template", () => {
    const outcome = catalog.result({
      id: "1.1",
      status: "fail",
      details: "Found %{a} and %{b}",
      details_bindings: { a: "%{b}", b: "B" },
    });
    expect(outcome?.failure?.message).toBe("Found %{b} and B");
  });

  it("joins the aggregate of the legacy id", () => {
    const aggregate: Aggregate = {
      benchmark_version: "2026-q3",
      denominator: 40,
      rates: { pass: 0.05, partial: 0, fail: 0.95, skip: 0 },
      applicable_denominator: 40,
      applicable_fail_rate: 0.95,
      source_url: `https://${host}/en/research/state-of-agent-ready-web/2026-q3`,
    };
    const withAggregate = makeCheckpointCatalog({
      host,
      aggregate: (legacyId) => (legacyId === "4.3" ? aggregate : null),
    });
    expect(
      withAggregate.result({ id: "4.3", status: "fail", score: 0, max_score: 25 })?.aggregate,
    ).toEqual(aggregate);
    expect(withAggregate.aggregate("ia.a2a-agent-card")).toEqual(aggregate);
    expect(withAggregate.aggregate("1.1")).toBeNull();
    expect(withAggregate.aggregate("ia.nope")).toBeNull();
    expect(catalog.aggregate("4.3")).toBeNull();
  });
});

const hasKeyDeep = (value: unknown, keys: ReadonlyArray<string>): boolean => {
  if (Arr.isArray(value)) {
    return Arr.some(value, (item) => hasKeyDeep(item, keys));
  }
  return Arr.some(
    Rec.toEntries(objectOf(value)),
    ([key, item]) => Arr.contains(keys, key) || hasKeyDeep(item, keys),
  );
};

describe("methodology documents", () => {
  it("the spec document has no weights or points", () => {
    const document = Result.getOrThrow(catalog.methodology());
    expect(hasKeyDeep(document, ["weight", "weights", "max_score", "category_weights"])).toBe(
      false,
    );
    expect(document["version"]).toBe(methodologyVersion);
    expect(document["scoring"]).toEqual({
      href: `/api/v2/methodology/${methodologyVersion}/scoring`,
    });
    expect(Arr.map(listOf(document["stages"]), (stage) => objectOf(stage)["id"])).toEqual([
      "find",
      "read",
      "act",
    ]);
    expect(document["supported_versions"]).toEqual(catalogVersions);
  });

  it("the scoring document has weights, points and grade bands", () => {
    const scoring = Result.getOrThrow(catalog.scoring());
    expect(scoring.category_weights["discovery"]).toBe(0.3);
    expect(scoring.grade_bands).toContainEqual({ min_score: 95, grade: "A+" });
    const a2a = Arr.findFirst(scoring.checkpoints, (entry) => entry.legacy_id === "4.3");
    expect(a2a._tag === "Some" ? [a2a.value.max_score, a2a.value.score_role] : []).toEqual([
      25,
      "bonus",
    ]);
    expect(Arr.every(scoring.checkpoints, (entry) => Number.isInteger(entry.max_score))).toBe(true);
  });

  it("an older scoring document keeps the points of its version", () => {
    const old = Result.getOrThrow(catalog.scoring("2026-08-24"));
    expect(Arr.every(old.checkpoints, (entry) => Number.isInteger(entry.max_score))).toBe(true);
  });

  it("unknown versions return an error", () => {
    expect(Result.isFailure(catalog.methodology("1999-01-01"))).toBe(true);
    expect(Result.isFailure(catalog.scoring("1999-01-01"))).toBe(true);
  });

  it("the changelog is newest first and uses stable ids", () => {
    const [latest] = changelog();
    expect(latest?.version).toBe([...catalogVersions].sort().at(-1));
    expect(
      Arr.every([...(latest?.retired ?? []), ...(latest?.revised ?? [])], (id) =>
        Str.startsWith(id, "ia."),
      ),
    ).toBe(true);
  });
});

describe("localize", () => {
  it("returns Dutch texts for nl and English for other locales", () => {
    const definition = definitionOf("1.1");
    const nl = localizeDefinition(definition, "nl");
    expect(nl.name).toBe("robots.txt aanwezig");
    expect(nl.fix.summary).toBe(definition.i18n.nl.fix_summary);
    expect(nl.fix.steps[0]?.action).toBe(definition.i18n.nl.steps[0]);
    expect(nl.verify.expect).toBe(definition.i18n.nl.verify_expect);
    expect(localizeDefinition(definition, "en")).toEqual(definition);
  });

  it("every definition with a verify expectation has a Dutch expectation", () => {
    for (const definition of allDefinitions()) {
      const nl = localizeDefinition(definition, "nl");
      expect(definition.verify.expect === null, definition.id).toBe(nl.verify.expect === null);
    }
  });

  it("returns Dutch practice names and changelog summaries for nl", () => {
    for (const item of [...arPractices(), ...changelog()]) {
      expect(localize(item, "nl")).toEqual({ ...item, ...item.i18n.nl });
      expect(localize(item, "en")).toEqual(item);
    }
  });
});

describe("Loader", () => {
  const practices = [{ id: "AR-FIND-01", strength: "MUST" as const }];
  const robotsPath = "checkpoints/ia.robots-txt.json";

  it("rejects a file with an invalid enum value", () => {
    const file = changedCopy(robotsPath, (data) => ({ ...data, stage: "discover" }));
    expect(failureMessage(loadCheckpoints([file], practices))).toMatch(/invalid stage/);
  });

  it("rejects a write command in verify", () => {
    const file = changedCopy(robotsPath, (data) => ({
      ...data,
      verify: { command: "curl -X POST https://{domain}/", expect: "x" },
    }));
    expect(failureMessage(loadCheckpoints([file], practices))).toMatch(/read-only/);
  });

  it("rejects a verify expectation without a Dutch text", () => {
    const file = changedCopy(robotsPath, (data) => {
      const { verify_expect: _dropped, ...nl } = objectOf(objectOf(data["i18n"])["nl"]);
      return { ...data, i18n: { nl } };
    });
    expect(failureMessage(loadCheckpoints([file], practices))).toMatch(
      /i18n.nl.verify_expect needs a text/,
    );
  });

  it("rejects a practice without a Dutch name", () => {
    const raw = objectOf(readDataFile("ar_practices.json"));
    const list = listOf(raw["practices"]);
    const changed = {
      ...raw,
      practices: Arr.map(list, (practice, index) => {
        const fields = objectOf(practice);
        return index === 0
          ? { ...fields, i18n: { nl: { ...objectOf(objectOf(fields["i18n"])["nl"]), name: "" } } }
          : practice;
      }),
    };
    const outcome = loadCatalogData({
      arPractices: { path: "ar_practices.json", data: changed },
      checkpoints: checkpointFiles,
      versions: versionFiles,
    });
    expect(failureMessage(outcome)).toMatch(/i18n.nl.name needs a text/);
  });

  it("rejects a version note without a Dutch summary", () => {
    const file = changedCopy("versions/2026-10-22.json", (data) => {
      const { i18n: _dropped, ...rest } = data;
      return rest;
    });
    const legacyIds = Arr.map(rawDefinitions(), (definition) => definition.legacy_id);
    expect(failureMessage(loadVersions([file], legacyIds))).toMatch(/missing key i18n/);
  });

  it("rejects each broken rule of a checkpoint file", () => {
    const cases: ReadonlyArray<
      readonly [(data: Record<string, unknown>) => Record<string, unknown>, RegExp]
    > = [
      [(data) => ({ ...data, extra: 1 }), /unknown key "extra"/],
      [(data) => ({ ...data, id: "ia.Robots" }), /id must match/],
      [(data) => ({ ...data, id: "ia.other" }), /file name must match id/],
      [(data) => ({ ...data, category: "other" }), /invalid category/],
      [(data) => ({ ...data, strength: "SHOULD" }), /full AR mapping needs strength MUST/],
      [(data) => ({ ...data, ar_mapping: "none" }), /ar_mapping none needs empty ar_practice_ids/],
      [(data) => ({ ...data, ar_practice_ids: ["AR-NOPE"] }), /unknown AR practice AR-NOPE/],
      [(data) => ({ ...data, evidence_type: "rumour" }), /invalid evidence_type/],
      [
        (data) => ({ ...data, references: [{ title: "a", url: "http://a", kind: "spec" }] }),
        /reference url needs https/,
      ],
      [
        (data) => ({ ...data, references: [{ title: "a", url: "https://a", kind: "blog" }] }),
        /invalid reference kind/,
      ],
      [
        (data) => ({ ...data, verify: { command: "wget https://{domain}/", expect: "x" } }),
        /must start with curl/,
      ],
      [
        (data) => ({ ...data, verify: { command: "curl https://{host}/", expect: "x" } }),
        /unknown placeholder \{host\}/,
      ],
      [
        (data) => ({
          ...data,
          lifecycle: { introduced: "soon", revised: [], retired: null, replaced_by: null },
        }),
        /lifecycle.introduced must be a date/,
      ],
    ];
    for (const [change, pattern] of cases) {
      const file = changedCopy(robotsPath, change);
      expect(failureMessage(loadCheckpoints([file], practices))).toMatch(pattern);
    }
  });

  it("rejects an enum field written as a list (review finding)", () => {
    for (const key of ["category", "stage", "evidence_type", "ar_mapping"]) {
      const file = changedCopy(robotsPath, (data) => ({ ...data, [key]: [data[key]] }));
      expect(failureMessage(loadCheckpoints([file], practices)), key).toMatch(
        new RegExp(`invalid ${key}`),
      );
    }
  });

  it("accepts the curl write-out variable in a verify command", () => {
    const file = changedCopy(robotsPath, (data) => ({
      ...data,
      verify: {
        command: "curl -s -o /dev/null -w '%{http_code}' https://{domain}/",
        expect: objectOf(data["verify"])["expect"],
      },
    }));
    expect(Result.isSuccess(loadCheckpoints([file], practices))).toBe(true);
  });

  it("rejects duplicate ids and unknown checkpoints in a version note", () => {
    const file = changedCopy(robotsPath, (data) => data);
    expect(failureMessage(loadCheckpoints([file, file], practices))).toMatch(
      /duplicate id: \["ia.robots-txt"\]/,
    );
    const note = changedCopy("versions/2026-10-22.json", (data) => ({ ...data, revised: ["9.9"] }));
    const legacyIds = Arr.map(rawDefinitions(), (definition) => definition.legacy_id);
    expect(failureMessage(loadVersions([note], legacyIds))).toMatch(/unknown checkpoint 9.9/);
  });
});

describe("Aggregate", () => {
  const rows: AggregateRows = aggregateRows(host, "v", {
    stable_checkpoints: { "1.1": { denominator: 3 } },
  });

  it("joins the latest published snapshot by legacy id", () => {
    const loaded = aggregateRows(host, "2026-q3", {
      stable_checkpoints: {
        "4.3": {
          denominator: 40,
          statuses: { pass: 2, partial: 0, fail: 38, skip: 0 },
          rates: { pass: 0.05, partial: 0, fail: 0.95, skip: 0 },
        },
      },
    });
    const aggregate = loaded.get("4.3");
    expect(aggregate?.benchmark_version).toBe("2026-q3");
    expect(aggregate?.denominator).toBe(40);
    expect(aggregate?.rates["fail"]).toBe(0.95);
    expect(aggregate?.source_url).toBe(
      `https://${host}/en/research/state-of-agent-ready-web/2026-q3`,
    );
    expect(loaded.get("1.1")).toBeUndefined();
  });

  it("the applicable fail rate leaves out the skipped rows", () => {
    const loaded = aggregateRows(host, "2026-q3", {
      stable_checkpoints: {
        "4.12": {
          denominator: 200,
          statuses: { pass: 10, partial: 10, fail: 20, skip: 160 },
          rates: { pass: 0.05, partial: 0.05, fail: 0.1, skip: 0.8 },
        },
        "4.13": {
          denominator: 200,
          statuses: { pass: 1, partial: 0, fail: 9, skip: 190 },
          rates: { pass: 0.005, partial: 0, fail: 0.045, skip: 0.95 },
        },
        "1.1": { denominator: 100, rates: { pass: 0.4, partial: 0.1, fail: 0.5, skip: 0 } },
      },
    });
    expect(loaded.get("4.12")?.rates["fail"]).toBe(0.1);
    expect(loaded.get("4.12")?.applicable_denominator).toBe(40);
    expect(loaded.get("4.12")?.applicable_fail_rate).toBe(0.5);
    expect(loaded.get("4.13")?.applicable_denominator).toBeLessThan(minApplicable);
    expect(loaded.get("4.13")?.applicable_fail_rate).toBeNull();
    expect(loaded.get("1.1")?.applicable_denominator).toBe(100);
    expect(loaded.get("1.1")?.applicable_fail_rate).toBe(0.5);
  });

  it("fills the missing rates with zero", () => {
    const loaded = aggregateRows(host, "2026-q4", {
      stable_checkpoints: { "1.1": { denominator: 3, rates: { pass: 1 } } },
    });
    expect(loaded.get("1.1")?.rates).toEqual({ pass: 1, partial: 0, fail: 0, skip: 0 });
    expect(aggregateRows(host, "x", null).size).toBe(0);
  });

  const counting = (
    outcomes: Array<"fail" | AggregateRows>,
  ): {
    readonly loader: Effect.Effect<AggregateRows, AggregateLoadFailed>;
    readonly loads: () => number;
  } => {
    let loads = 0;
    const loader = Effect.suspend(() => {
      loads += 1;
      const next = outcomes.shift() ?? "fail";
      return next === "fail" ? Effect.fail(new AggregateLoadFailed()) : Effect.succeed(next);
    });
    return { loader, loads: () => loads };
  };

  it.effect("caches the rows until the cache is reset", () =>
    Effect.gen(function* () {
      const source = counting([new Map(), rows]);
      const cache = yield* makeAggregateCache(source.loader);
      expect((yield* cache.rows(0)).size).toBe(0);
      expect((yield* cache.rows(1)).size).toBe(0);
      expect(source.loads()).toBe(1);
      yield* cache.reset;
      expect((yield* cache.rows(2)).get("1.1")?.denominator).toBe(3);
      expect(yield* cache.forLegacyId("1.1", 3)).toEqual(rows.get("1.1"));
      expect(yield* cache.forLegacyId("4.3", 3)).toBeNull();
      expect(source.loads()).toBe(2);
    }),
  );

  it.effect("a failed load is cached for a short time", () =>
    Effect.gen(function* () {
      const source = counting(["fail", "fail", "fail"]);
      const cache = yield* makeAggregateCache(source.loader);
      expect((yield* cache.rows(0)).size).toBe(0);
      expect(source.loads()).toBe(1);
      expect((yield* cache.rows(errorTtlMillis - 1)).size).toBe(0);
      expect(source.loads()).toBe(1);
      expect((yield* cache.rows(errorTtlMillis)).size).toBe(0);
      expect(source.loads()).toBe(2);
    }),
  );

  it.effect("keeps the stale rows and waits before the next reload", () =>
    Effect.gen(function* () {
      const source = counting([rows, "fail", "fail"]);
      const cache = yield* makeAggregateCache(source.loader);
      const loaded = yield* cache.rows(0);
      expect(source.loads()).toBe(1);
      const staleAt = ttlMillis + 1;
      expect(yield* cache.rows(staleAt)).toBe(loaded);
      expect(source.loads()).toBe(2);
      expect(yield* cache.rows(staleAt + 1)).toBe(loaded);
      expect(source.loads()).toBe(2);
    }),
  );

  it.effect("serves fresh rows before the time to live ends and reloads after it", () =>
    Effect.gen(function* () {
      const second: AggregateRows = new Map();
      const source = counting([rows, second]);
      const cache = yield* makeAggregateCache(source.loader);
      yield* cache.rows(0);
      expect(yield* cache.rows(ttlMillis - 1)).toBe(rows);
      expect(source.loads()).toBe(1);
      expect(yield* cache.rows(ttlMillis)).toBe(second);
      expect(source.loads()).toBe(2);
    }),
  );

  it.effect("a cache reset ends the wait", () =>
    Effect.gen(function* () {
      const source = counting(["fail", rows]);
      const cache = yield* makeAggregateCache(source.loader);
      expect((yield* cache.rows(0)).size).toBe(0);
      yield* cache.reset;
      expect(yield* cache.rows(1)).toBe(rows);
      expect(source.loads()).toBe(2);
    }),
  );
});
