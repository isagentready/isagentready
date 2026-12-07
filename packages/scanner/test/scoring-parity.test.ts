/**
 * Replays the seeded random inputs of `parity/scoring-oracle.exs` against the
 * TypeScript scoring, methodology and classifier ports. Each case compares
 * the result with the result of the Elixir code, value for value. Regenerate
 * the fixture with the command at the top of the oracle.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import * as Result from "effect/Result";
import { classifySurfaces, isCommerceSite } from "../src/checkers/surfaces.ts";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "../src/json.ts";
import {
  activeScannerCheckpointIds,
  checkpointMetadata,
  checkpoints,
  isActiveCheckpoint,
  isStableCheckpoint,
  MethodologyCategory,
  methodologyVersion,
  profileRequiresCategory,
  profileScores,
  retiredCheckpointIds,
  scannerCheckpointIds,
  supportedVersions,
  updatesBetween,
} from "../src/methodology.ts";
import { actionImpact, scoreScanWithMethodology } from "../src/methodology-registry.ts";
import { calculateOverall, type PlainCategoryResult, scoreScan } from "../src/scoring.ts";
import { classifyWebsite } from "../src/website-classifier.ts";
import compressedFixture from "./parity/scoring-results.json.gz?inline";

/** Decompresses the gzip fixture with the web streams API. */
const gunzip = (dataUrl: string): Effect.Effect<string> => {
  const base64 = Str.slice(dataUrl, Option.getOrElse(Str.indexOf(",")(dataUrl), () => -1) + 1);
  const bytes = Uint8Array.from(atob(base64), (character) =>
    Option.getOrElse(Str.charCodeAt(0)(character), () => 0),
  );
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return Effect.promise(() => new Response(stream).text());
};

const fixture = decodeJson(await Effect.runPromise(gunzip(compressedFixture)));

const root: Readonly<Record<string, JsonValue>> =
  Result.isSuccess(fixture) && isJsonObject(fixture.success) ? fixture.success : {};

const objectAt = (value: JsonValue | undefined): Readonly<Record<string, JsonValue>> =>
  isJsonObject(value) ? value : {};

const listAt = (value: JsonValue | undefined): ReadonlyArray<JsonValue> =>
  isJsonArray(value) ? value : [];

const stringAt = (value: JsonValue | undefined): string => (typeof value === "string" ? value : "");

const casesOf = (name: string): ReadonlyArray<Readonly<Record<string, JsonValue>>> =>
  Arr.map(listAt(root[name]), objectAt);

/** Rebuilds a category map from the compact `[id, status, score, max_score]` checkpoints. */
const categoryInput = (value: JsonValue): Readonly<Record<string, unknown>> => {
  const category = objectAt(value);
  const checkpointsList = Arr.map(listAt(category["checkpoints"]), (checkpoint) => {
    const [id, status, score, maxScore] = listAt(checkpoint);
    return { id, status, score, max_score: maxScore };
  });
  return {
    category: category["category"],
    checkpoints: checkpointsList,
    ...(category["score"] === null || category["score"] === undefined
      ? {}
      : { score: category["score"] }),
    ...(category["max_score"] === null || category["max_score"] === undefined
      ? {}
      : { max_score: category["max_score"] }),
  };
};

const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

/** Deep equality of JSON values. An `undefined` property counts as absent, as in JSON. */
const sameJson = (left: unknown, right: unknown): boolean => {
  if (Arr.isArray(left)) {
    return sameArray(left, right);
  }
  if (Arr.isArray(right)) {
    return false;
  }
  if (isPlainObject(left)) {
    return sameObject(left, right);
  }
  if (isPlainObject(right)) {
    return false;
  }
  return (left ?? null) === (right ?? null);
};

/** `true` when `right` is an array of the same length with equal items. */
const sameArray = (left: ReadonlyArray<unknown>, right: unknown): boolean =>
  Arr.isArray(right) &&
  left.length === right.length &&
  Arr.every(left, (item, index) => sameJson(item, right[index]));

/** `true` when `right` is a plain object with equal values for each key of both objects. */
const sameObject = (left: Readonly<Record<string, unknown>>, right: unknown): boolean =>
  isPlainObject(right) &&
  Arr.every([...new Set([...Rec.keys(left), ...Rec.keys(right)])], (key) =>
    sameJson(left[key], right[key]),
  );

describe("scoring parity with the Elixir oracle", () => {
  it("has the fixture", () => {
    expect(Result.isSuccess(fixture)).toBe(true);
    expect(casesOf("score_scan").length).toBeGreaterThanOrEqual(3000);
  });

  // One test per block of 250 cases, so each test stays small.
  const scoreCases = casesOf("score_scan");
  const blocks = Arr.map(
    Arr.range(0, Math.ceil(scoreCases.length / 250) - 1),
    (block) => [block * 250, Math.min(scoreCases.length, (block + 1) * 250)] as const,
  );

  it.each(blocks)(
    "scores random category results %i to %i as Elixir does (score_scan/2 and profile_scores/2)",
    (from, to) => {
      const mismatches: Array<string> = [];
      for (const [offset, testCase] of scoreCases.slice(from, to).entries()) {
        const index = from + offset;
        const version = stringAt(testCase["version"]);
        const surfacesValue = testCase["surfaces"];
        const input = Arr.map(listAt(testCase["categories"]), categoryInput);
        const scored = scoreScanWithMethodology(input, {
          methodologyVersion: version,
          ...(isJsonArray(surfacesValue)
            ? { surfaces: Arr.map(surfacesValue, (surface) => stringAt(surface)) }
            : {}),
        });
        if (Result.isFailure(scored)) {
          mismatches.push(`${index}: unsupported version`);
          continue;
        }
        const result = scored.success;
        const actual = {
          overall_score: result.overall_score,
          letter_grade: result.letter_grade,
          scored: Arr.map(result.categories, (category) => [
            category.category,
            category.score,
            category.max_score,
            category.percentage,
            category.weight,
            category.letter_grade,
            category.available,
            category.completeness,
          ]),
          score_components: result.score_components,
        };
        const expected = {
          overall_score: testCase["overall_score"],
          letter_grade: testCase["letter_grade"],
          scored: testCase["scored"],
          score_components: testCase["score_components"],
        };
        const stable = result.score_components.stable_core;
        const profiles = profileScores(result.categories, {
          methodologyVersion: version,
          unavailableCategories: [...stable.failed_categories, ...stable.missing_categories],
        });
        const experimental = profileScores(result.categories, {
          methodologyVersion: version,
          includeExperimental: true,
        });
        const profileView = (scores: typeof profiles): unknown =>
          Result.isSuccess(scores) ? scores.success : "raised";
        const expectedProfile = (value: JsonValue | undefined): unknown =>
          isJsonObject(value) && value["raised"] !== undefined ? "raised" : value;
        const same =
          sameJson(actual, expected) &&
          sameJson(profileView(profiles), expectedProfile(testCase["profiles"])) &&
          sameJson(profileView(experimental), expectedProfile(testCase["experimental_profiles"]));
        if (!same) {
          mismatches.push(`case ${index} (${version}, ${stringAt(testCase["style"])})`);
        }
      }
      expect(mismatches).toEqual([]);
    },
  );

  it("matches calculate_overall/1 and the legacy score_scan/1", () => {
    for (const testCase of casesOf("plain")) {
      const categories: ReadonlyArray<PlainCategoryResult> = Arr.map(
        listAt(testCase["categories"]),
        (entry) => {
          const [category, score, maxScore] = listAt(entry);
          return {
            category: stringAt(category),
            score: typeof score === "number" ? score : 0,
            max_score: typeof maxScore === "number" ? maxScore : 0,
          };
        },
      );
      const scored = scoreScan(categories);
      expect(calculateOverall(categories)).toBe(testCase["overall"]);
      expect([scored.overall_score, scored.letter_grade]).toEqual([
        testCase["overall_score"],
        testCase["letter_grade"],
      ]);
      expect(
        Arr.map(scored.categories, (category) => [
          category.percentage,
          category.weight,
          category.letter_grade,
        ]),
      ).toEqual(testCase["scored"]);
    }
  });

  it("matches action_impact/2", () => {
    for (const testCase of casesOf("action_impact")) {
      const categories = Arr.map(listAt(testCase["categories"]), objectAt);
      expect(actionImpact(categories, objectAt(testCase["action"]))).toEqual(testCase["result"]);
    }
  });

  it("classifies the industry and the storefront of random pages as Elixir does", () => {
    for (const testCase of casesOf("website")) {
      const html = stringAt(testCase["html"]);
      expect([classifyWebsite(html, stringAt(testCase["url"])), isCommerceSite(html)]).toEqual([
        testCase["industry"],
        testCase["commerce"],
      ]);
    }
  });

  it("classifies the surfaces of random evidence as Elixir does", () => {
    for (const testCase of casesOf("surfaces")) {
      expect(classifySurfaces(stringAt(testCase["html"]), listAt(testCase["categories"]))).toEqual(
        testCase["surfaces"],
      );
    }
  });
});

describe("methodology tables match the Elixir registry", () => {
  const tables = objectAt(root["methodology"]);
  const ids = [...checkpoints().keys(), "9.9", "1.99", "te.1"];

  it("has the same versions and checkpoint id lists", () => {
    expect(methodologyVersion).toBe(tables["version"]);
    expect(supportedVersions).toEqual(tables["supported_versions"]);
    expect(scannerCheckpointIds()).toEqual(tables["scanner_checkpoint_ids"]);
    expect(retiredCheckpointIds()).toEqual(tables["retired_checkpoint_ids"]);
  });

  it("resolves the activity and the metadata of each checkpoint in each version", () => {
    const active = objectAt(tables["active"]);
    const metadata = objectAt(tables["metadata"]);
    for (const version of supportedVersions) {
      expect(
        Arr.sort(
          Arr.filter(ids, (id) => isActiveCheckpoint(id, version)),
          Order.String,
        ),
      ).toEqual(Arr.sort(Arr.map(listAt(active[version]), stringAt), Order.String));
      const byId = objectAt(metadata[version]);
      for (const id of checkpoints().keys()) {
        expect(checkpointMetadata(id, version)).toEqual(byId[id]);
      }
    }
  });

  it("lists the scanner checkpoint ids of each category in each version", () => {
    const scannerIds = objectAt(tables["scanner_ids"]);
    for (const version of supportedVersions) {
      const byCategory = objectAt(scannerIds[version]);
      for (const category of MethodologyCategory.literals) {
        expect(activeScannerCheckpointIds(category, version)).toEqual(byCategory[category]);
      }
    }
  });

  it("knows which profile needs which category", () => {
    for (const row of listAt(tables["requires"])) {
      const [version, profile, category, expected] = listAt(row);
      expect(profileRequiresCategory(profile, category, stringAt(version))).toBe(expected);
    }
  });

  it("knows the stable checkpoints of each profile", () => {
    for (const row of listAt(tables["stable"])) {
      const [id, profile, expected] = listAt(row);
      expect(isStableCheckpoint(id, profile)).toBe(expected);
    }
  });

  it("lists the updates between two versions", () => {
    for (const row of listAt(tables["updates"])) {
      const [from, to, expected] = listAt(row);
      expect(updatesBetween(from, to)).toEqual(expected);
    }
  });
});
