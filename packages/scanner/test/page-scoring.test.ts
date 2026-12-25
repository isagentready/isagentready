/**
 * The page score: the headline rule of a version on its page checkpoints.
 * The seeded property tests name the seed of a failed case.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import { checkpointTotals } from "../src/checkpoint.ts";
import { scoreHeadline } from "../src/headline-scoring.ts";
import { version202701 } from "../src/methodology-2027-01.ts";
import { scorePageWithMethodology, validatePageVersion } from "../src/methodology-registry.ts";
import { type PageScore, scorePage } from "../src/page-scoring.ts";
import * as Q from "../src/rational.ts";
import {
  evidence,
  fail,
  notMeasured,
  partial,
  pass,
  randomCheckpoint,
  randomSurfaces,
  seeded,
  skip,
} from "./support/headline.ts";

const cases = 1500;

type Evidence = ReturnType<typeof evidence>;
type Overrides = Parameters<typeof evidence>[0];

const pageCheckpoints = Arr.filter(version202701.checkpoints, ({ scope }) => scope === "page");
const pageIds = Arr.map(pageCheckpoints, ({ id }) => id);
const scoredIds = Arr.flatMap(pageCheckpoints, ({ evidence: source, id }) =>
  source === "training_exposure" ? [] : [id],
);
const headlineIn = (category: string): ReadonlyArray<string> =>
  Arr.flatMap(pageCheckpoints, (checkpoint) =>
    checkpoint.role === "headline" && checkpoint.category === category ? [checkpoint.id] : [],
  );
const accessIds = headlineIn("access_discovery");
const contentIds = headlineIn("readable_content");
const interactionIds = headlineIn("interaction");
const headlineIds = [...accessIds, ...contentIds, ...interactionIds];

/** Complete evidence of a page scan: the page checkpoints only. */
const pageEvidence = (overrides: Overrides = {}): Evidence =>
  Arr.map(evidence(overrides), (category) => {
    const checkpoints = Arr.filter(category.checkpoints, ({ id }) => Arr.contains(pageIds, id));
    return { ...category, ...checkpointTotals(checkpoints), checkpoints };
  });

const each = (
  ids: ReadonlyArray<string>,
  build: (id: string) => ReturnType<typeof pass>,
): Readonly<Record<string, ReturnType<typeof pass>>> =>
  Rec.fromEntries(Arr.map(ids, (id) => [id, build(id)]));

const score = (overrides: Overrides = {}, surfaces: ReadonlyArray<string> = ["website"]) =>
  scorePage(version202701, pageEvidence(overrides), surfaces);

const categoryOf = (result: PageScore, id: string) =>
  Arr.findFirst(result.categories, (category) => category.id === id).pipe((found) =>
    found._tag === "Some" ? found.value : undefined,
  );

describe("scorePage: the outcomes", () => {
  it("scores a page whose checkpoints all pass with 100, without a grade", () => {
    const result = score();
    expect(result.outcome.status).toBe("scored");
    expect(result.page_score).toBe(100);
    expect(result.methodology_version).toBe("2027-01");
    expect(result).not.toHaveProperty("letter_grade");
    expect(result).not.toHaveProperty("overall_score");
    for (const category of result.categories) {
      expect(category).not.toHaveProperty("grade");
    }
  });

  it("uses the weights 35, 35 and 15, and leaves out Agent interfaces on each surface", () => {
    for (const surfaces of [["website"], ["website", "api", "auth", "mcp"]]) {
      expect(
        Arr.map(score({}, surfaces).categories, ({ id, weight }) => [id, weight]),
      ).toStrictEqual([
        ["access_discovery", 35],
        ["readable_content", 35],
        ["interaction", 15],
      ]);
    }
  });

  it.each([
    ["bot_access_challenge", "access_challenge"],
    ["bot_access_blocked", "access_blocked"],
    ["x_failed", "access_error"],
  ])("is not measurable when the gate fails with %s", (code, reason) => {
    const result = score({ "1.8": fail("1.8", 10, code) });
    expect(result.outcome).toMatchObject({ status: "not_measurable", reason });
    expect(result.page_score).toBeNull();
    expect(Arr.map(result.categories, ({ percentage }) => percentage)).toStrictEqual([
      null,
      null,
      null,
    ]);
  });

  it("is incomplete when too many points of the page are not measured", () => {
    const result = score(each(contentIds, notMeasured));
    expect(result.outcome).toStrictEqual({ status: "incomplete", reason: "not_measured" });
    expect(result.page_score).toBeNull();
    expect(Arr.every(result.categories, ({ percentage }) => percentage === null)).toBe(true);
  });

  it("is incomplete when a page checkpoint has no evidence", () => {
    const result = score({ "3.1": undefined });
    expect(result.outcome).toStrictEqual({ status: "incomplete", reason: "contract_violation" });
    expect(result.page_score).toBeNull();
  });

  it("is incomplete when the evidence holds a checkpoint of the origin", () => {
    const result = scorePage(version202701, evidence(), ["website"]);
    expect(result.outcome).toStrictEqual({ status: "incomplete", reason: "contract_violation" });
    expect(result.page_score).toBeNull();
  });
});

describe("scorePage: the arithmetic", () => {
  it("takes the weighted mean of the category percentages", () => {
    const half = (id: string) => partial(id, 5, 10);
    const result = score(each(contentIds, half));
    expect(categoryOf(result, "readable_content")?.percentage).toBe(50);
    expect(result.page_score).toBe(Q.percentage(Q.fraction(35 * 2 + 35 + 15 * 2, 85 * 2)));
  });

  it("rounds half up, and shows 99 for a score below 100", () => {
    // The access category gives 199 of 200 points or more: the score is over 99.5.
    const [first, ...others] = accessIds;
    const almost = score({
      ...each(others, (id) => pass(id, 1000)),
      [first ?? ""]: partial(first ?? "", 999, 1000),
    });
    expect(almost.page_score).toBe(99);
    expect(categoryOf(almost, "access_discovery")?.percentage).toBe(99);
    // 17 of 20 points of access: 100 - 35 * 0.15 / 0.85 = 93.82, thus 94.
    const share = score(each(accessIds, (id) => partial(id, 17, 20)));
    expect(share.page_score).toBe(94);
  });

  it("ignores bonus, hygiene and informational checkpoints", () => {
    const other = Arr.filter(scoredIds, (id) => id !== "1.8" && !Arr.contains(headlineIds, id));
    expect(other.length).toBeGreaterThan(0);
    const failed = score(each(other, (id) => fail(id)));
    expect(failed.outcome.status).toBe("scored");
    expect(failed.page_score).toBe(100);
  });

  it("does not change the site score of the same version", () => {
    const before = scoreHeadline(version202701, evidence(), ["website"]);
    score();
    expect(scoreHeadline(version202701, evidence(), ["website"])).toStrictEqual(before);
  });
});

describe("scorePage: the properties", () => {
  const randomOverrides = (random: () => number) =>
    each(scoredIds, (id) => randomCheckpoint(id, random));
  const pick = (random: () => number): string =>
    headlineIds[Math.floor(random() * headlineIds.length)] ?? "3.1";

  it("keeps each percentage inside 0 to 100, and has a score only with the outcome scored", () => {
    for (let seed = 1; seed <= cases; seed += 1) {
      const random = seeded(seed);
      const result = score(randomOverrides(random), randomSurfaces(random));
      for (const value of [
        result.page_score,
        ...Arr.map(result.categories, ({ percentage }) => percentage),
      ]) {
        expect(
          value === null || (Number.isInteger(value) && value >= 0 && value <= 100),
          `seed ${seed}`,
        ).toBe(true);
      }
      expect(result.page_score !== null, `seed ${seed}`).toBe(result.outcome.status === "scored");
      if (result.page_score === null) {
        expect(
          Arr.every(result.categories, ({ percentage }) => percentage === null),
          `seed ${seed}`,
        ).toBe(true);
      }
    }
  });

  it("never lowers the score when a failed or partial checkpoint passes, except 3.1", () => {
    let compared = 0;
    for (let seed = 1; seed <= cases; seed += 1) {
      const random = seeded(seed);
      const overrides = randomOverrides(random);
      const id = pick(random);
      const current = overrides[id];
      if (id === "3.1" || (current?.status !== "fail" && current?.status !== "partial")) {
        continue;
      }
      const before = score(overrides).page_score;
      const after = score({ ...overrides, [id]: pass(id, current.max_score) }).page_score;
      if (before !== null && after !== null) {
        compared += 1;
        expect(after, `seed ${seed}, ${id}`).toBeGreaterThanOrEqual(before);
      }
    }
    expect(compared).toBeGreaterThan(100);
  });

  it("never gives a lower score for not measured than for a fail", () => {
    let compared = 0;
    for (let seed = 1; seed <= cases; seed += 1) {
      const random = seeded(seed);
      const overrides = randomOverrides(random);
      const id = pick(random);
      const maximum = Math.max(1, overrides[id]?.max_score ?? 1);
      const failed = score({ ...overrides, [id]: fail(id, maximum) }).page_score;
      const unmeasured = score({ ...overrides, [id]: notMeasured(id) }).page_score;
      if (failed !== null && unmeasured !== null) {
        compared += 1;
        expect(unmeasured, `seed ${seed}, ${id}`).toBeGreaterThanOrEqual(failed);
      }
    }
    expect(compared).toBeGreaterThan(100);
  });

  it("can lower the score when 3.1 stops failing and Interaction starts to apply", () => {
    const others = each(
      Arr.filter(interactionIds, (id) => id !== "3.1"),
      (id) => fail(id),
    );
    const before = score({ ...others, "3.1": fail("3.1", 20) });
    const after = score({ ...others, "3.1": pass("3.1", 20) });
    expect(categoryOf(before, "interaction")?.state).not.toBe("scored");
    expect(categoryOf(after, "interaction")?.state).toBe("scored");
    expect(after.page_score ?? 100).toBeLessThan(before.page_score ?? 0);
  });

  it("leaves a category without an applicable checkpoint out of the sum", () => {
    const result = score(each(interactionIds, (id) => skip(id)));
    expect(result.outcome.status).toBe("scored");
    expect(categoryOf(result, "interaction")?.state).not.toBe("scored");
    expect(result.page_score).toBe(100);
  });
});

describe("the versions with a page score", () => {
  it("accepts 2027-01 and refuses a version without checkpoint scopes", () => {
    expect(validatePageVersion("2027-01")).toStrictEqual(Result.succeed("2027-01"));
    for (const version of ["2026-10-30", "none"]) {
      expect(validatePageVersion(version)).toMatchObject({
        failure: { _tag: "@isagentready/scanner/PageScoreUnsupported", version },
      });
      expect(
        Result.isFailure(scorePageWithMethodology(pageEvidence(), { methodologyVersion: version })),
      ).toBe(true);
    }
  });
});
