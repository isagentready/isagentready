/**
 * Property tests of the scoring invariants of methodology `2027-01`, on
 * seeded random evidence. A failure names the seed of the case.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import { gradeIn, scoreHeadline } from "../src/headline-scoring.ts";
import { version202701 } from "../src/methodology-2027-01.ts";
import * as Q from "../src/rational.ts";
import {
  evidence,
  evidenceIds,
  fail,
  notMeasured,
  pass,
  randomCheckpoint,
  randomEvidence,
  randomSurfaces,
  seeded,
} from "./support/headline.ts";

const cases = 1500;

const headlineIds = Arr.flatMap(version202701.checkpoints, (checkpoint) =>
  checkpoint.role === "headline" ? [checkpoint.id] : [],
);

const interfaceIds = Arr.flatMap(version202701.checkpoints, (checkpoint) =>
  checkpoint.category === "agent_interfaces" ? [checkpoint.id] : [],
);

const pick = <A>(items: ReadonlyArray<A>, random: () => number): A | undefined =>
  items[Math.floor(random() * items.length)];

/** The evidence with one checkpoint replaced. */
const replace = (
  input: ReturnType<typeof evidence>,
  id: string,
  next: (current: { readonly max_score: number }) => ReturnType<typeof pass>,
): ReturnType<typeof evidence> =>
  Arr.map(input, (category) => ({
    ...category,
    checkpoints: Arr.map(category.checkpoints, (checkpoint) =>
      checkpoint.id === id ? next(checkpoint) : checkpoint,
    ),
  }));

const statusOf = (input: ReturnType<typeof evidence>, id: string): string | undefined =>
  Arr.findFirst(
    Arr.flatMap(input, (category) => category.checkpoints),
    (checkpoint) => checkpoint.id === id,
  ).pipe((found) => (found._tag === "Some" ? found.value.status : undefined));

describe("methodology 2027-01: scoring invariants", () => {
  it("keeps every score and percentage inside 0 to 100, and gives a grade only with a score", () => {
    for (let seed = 1; seed <= cases; seed += 1) {
      const random = seeded(seed);
      const result = scoreHeadline(version202701, randomEvidence(random), randomSurfaces(random));
      const values = [
        result.overall_score,
        result.bonus.adoption_percentage,
        ...Arr.map(result.categories, (category) => category.percentage),
        ...Arr.map(Rec.values(result.profiles), (profile) => profile.score),
      ];
      for (const value of values) {
        expect(
          value === null || (Number.isInteger(value) && value >= 0 && value <= 100),
          `seed ${seed}`,
        ).toBe(true);
      }
      expect(result.letter_grade === null, `seed ${seed}`).toBe(result.overall_score === null);
      expect(result.overall_score !== null, `seed ${seed}`).toBe(
        result.outcome.status === "scored",
      );
    }
  });

  it("gives a grade that never falls when the score rises", () => {
    const rank = (grade: string): number => ["F", "D", "C", "B", "A"].indexOf(grade);
    for (let value = 1; value <= 100; value += 1) {
      expect(rank(gradeIn(version202701.gradeBands, value))).toBeGreaterThanOrEqual(
        rank(gradeIn(version202701.gradeBands, value - 1)),
      );
    }
  });

  it("never lowers the headline when a measured checkpoint passes", () => {
    let compared = 0;
    for (let seed = 1; seed <= cases; seed += 1) {
      const random = seeded(seed);
      const input = randomEvidence(random);
      const surfaces = randomSurfaces(random);
      // 3.1 is the exception of the proposal: when it stops failing, the
      // interaction category starts to apply (see methodology-2027-01.md).
      const candidates = Arr.filter(headlineIds, (id) => {
        const status = statusOf(input, id);
        return id !== "3.1" && (status === "fail" || status === "partial");
      });
      const id = pick(candidates, random);
      if (id === undefined) {
        continue;
      }
      const before = scoreHeadline(version202701, input, surfaces);
      const after = scoreHeadline(
        version202701,
        replace(input, id, (current) => pass(id, current.max_score)),
        surfaces,
      );
      if (before.overall_score !== null && after.overall_score !== null) {
        compared += 1;
        expect(after.overall_score, `seed ${seed}, ${id}`).toBeGreaterThanOrEqual(
          before.overall_score,
        );
      }
      expect(after.outcome.status, `seed ${seed}, ${id}`).toBe(before.outcome.status);
    }
    expect(compared).toBeGreaterThan(0);
  });

  it("never lowers the headline of a site whose interface works when the interface is detected", () => {
    let compared = 0;
    for (let seed = 1; seed <= cases; seed += 1) {
      const random = seeded(seed);
      const working = Rec.fromEntries(Arr.map(interfaceIds, (id) => [id, pass(id)]));
      const input = evidence({
        ...Rec.fromEntries(Arr.map(evidenceIds, (id) => [id, randomCheckpoint(id, random)])),
        ...working,
      });
      const without = scoreHeadline(version202701, input, ["website"]);
      const surfaces =
        pick(
          [
            ["website", "api"],
            ["website", "mcp"],
            ["website", "api", "auth", "mcp"],
          ],
          random,
        ) ?? [];
      const detected = scoreHeadline(version202701, input, surfaces);
      if (without.overall_score !== null && detected.overall_score !== null) {
        compared += 1;
        expect(detected.overall_score, `seed ${seed}`).toBeGreaterThanOrEqual(
          without.overall_score,
        );
      }
    }
    expect(compared).toBeGreaterThan(0);
  });

  it("divides by the sum of the weights of the scored categories", () => {
    let checked = 0;
    for (let seed = 1; seed <= cases; seed += 1) {
      const random = seeded(seed);
      const result = scoreHeadline(version202701, randomEvidence(random), randomSurfaces(random));
      const scored = Arr.filter(result.categories, (category) => category.state === "scored");
      if (result.overall_score === null || scored.length === 0) {
        continue;
      }
      checked += 1;
      // The weighted mean of the rounded category percentages differs from
      // the exact headline by less than one point.
      const weights = Arr.reduce(scored, 0, (sum, category) => sum + category.weight);
      const weighted = Arr.reduce(
        scored,
        0,
        (sum, category) => sum + (category.percentage ?? 0) * category.weight,
      );
      expect(
        Math.abs(weighted / weights - result.overall_score),
        `seed ${seed}`,
      ).toBeLessThanOrEqual(1);
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("gives the same headline as the categories when all scored categories have one percentage", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const random = seeded(seed);
      const share = Math.floor(random() * 11);
      const input = evidence(
        Rec.fromEntries(
          Arr.map(evidenceIds, (id) => [
            id,
            id === "1.8" ? pass(id) : { ...pass(id, 10), score: share, status: "partial" as const },
          ]),
        ),
      );
      const result = scoreHeadline(version202701, input, randomSurfaces(random));
      expect(result.overall_score, `seed ${seed}`).toBe(Q.percentage(Q.fraction(share, 10)));
    }
  });

  it("never counts a not-measured checkpoint as a fail", () => {
    let compared = 0;
    for (let seed = 1; seed <= cases; seed += 1) {
      const random = seeded(seed);
      const input = randomEvidence(random);
      const surfaces = randomSurfaces(random);
      const id = pick(headlineIds, random) ?? "1.2";
      const asFail = scoreHeadline(
        version202701,
        replace(input, id, (current) => fail(id, Math.max(1, current.max_score))),
        surfaces,
      );
      const asNotMeasured = scoreHeadline(
        version202701,
        replace(input, id, () => notMeasured(id)),
        surfaces,
      );
      if (asFail.overall_score !== null && asNotMeasured.overall_score !== null) {
        compared += 1;
        expect(asNotMeasured.overall_score, `seed ${seed}, ${id}`).toBeGreaterThanOrEqual(
          asFail.overall_score,
        );
      }
      const failed = Arr.findFirst(asNotMeasured.checkpoints, (checkpoint) => checkpoint.id === id);
      expect(failed._tag === "Some" && failed.value.status, `seed ${seed}`).toBe("skip");
    }
    expect(compared).toBeGreaterThan(0);
  });
});

describe("methodology 2027-01: the exception of the interaction rule", () => {
  it("can lower the headline when 3.1 stops failing and the interaction category starts to apply", () => {
    const before = scoreHeadline(
      version202701,
      evidence({
        "3.1": fail("3.1", 20),
        "3.9": fail("3.9"),
        "3.13": fail("3.13"),
        "3.14": fail("3.14"),
      }),
      ["website"],
    );
    const after = scoreHeadline(
      version202701,
      evidence({ "3.9": fail("3.9"), "3.13": fail("3.13"), "3.14": fail("3.14") }),
      ["website"],
    );
    // Access 100 %, readable content 105 of 125 points, no interaction category.
    expect(before.overall_score).toBe(Q.percentage(Q.fraction(35 * 125 + 35 * 105, 70 * 125)));
    expect(after.overall_score ?? 0).toBeLessThan(before.overall_score ?? 0);
  });
});
