/**
 * Review of methodology `2027-01`: proof cases for the scoring. Each case
 * states the expected behaviour and fails on the code under review.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import { headlineImpact, scoreHeadline } from "../src/headline-scoring.ts";
import { version202701 } from "../src/methodology-2027-01.ts";
import {
  evidence,
  evidenceIds,
  fail,
  notMeasured,
  pass,
  randomCheckpoint,
  randomSurfaces,
  seeded,
  skip,
} from "./support/headline.ts";

const headlineIds = Arr.flatMap(version202701.checkpoints, (checkpoint) =>
  checkpoint.role === "headline" ? [checkpoint.id] : [],
);

const score = (
  overrides: Parameters<typeof evidence>[0],
  surfaces: ReadonlyArray<string> = ["website"],
) => scoreHeadline(version202701, evidence(overrides), surfaces);

/**
 * The random scan of a seed and one random headline checkpoint in it. When a
 * pass of that checkpoint lowers the overall score: the checkpoint id and a
 * note. Else `null`.
 */
const loweredBy = (seed: number): readonly [string, string] | null => {
  const random = seeded(seed);
  const base = Rec.fromEntries(Arr.map(evidenceIds, (id) => [id, randomCheckpoint(id, random)]));
  const surfaces = randomSurfaces(random);
  const id = headlineIds[Math.floor(random() * headlineIds.length)] ?? "1.2";
  const current = base[id];
  if (
    current === undefined ||
    current.status === "pass" ||
    current.reason_code === "not_measured_timeout"
  ) {
    return null;
  }
  const before = scoreHeadline(version202701, evidence(base), surfaces).overall_score;
  const after = scoreHeadline(
    version202701,
    evidence({ ...base, [id]: pass(id) }),
    surfaces,
  ).overall_score;
  return before !== null && after !== null && after < before
    ? [id, `seed ${seed}: ${current.status} -> pass, ${before} -> ${after}`]
    : null;
};

describe("review: a passed checkpoint never lowers the headline", () => {
  it("holds for every headline checkpoint and every start status (skip, fail, partial)", () => {
    const lowered = new Map<string, string>();
    for (let seed = 1; seed <= 4000; seed += 1) {
      const found = loweredBy(seed);
      if (found !== null && !lowered.has(found[0])) {
        lowered.set(...found);
      }
    }
    // The decision list names 3.1 as the one exception.
    lowered.delete("3.1");
    expect(Rec.fromEntries(lowered)).toEqual({});
  });

  // Accepted exception of the proposal rule for Interaction (methodology-2027-01.md,
  // section 1.5): a first interactive element makes the category apply, and a
  // failed 3.14 then counts. The test pins the documented behaviour.
  it("keeps the documented exception when a first form makes Interaction apply", () => {
    const noInteractive = {
      "3.9": skip("3.9"),
      "3.10": skip("3.10"),
      "3.11": skip("3.11"),
      "3.13": skip("3.13"),
      "3.15": skip("3.15"),
      "3.14": fail("3.14"),
    };
    const before = score(noInteractive);
    const after = score({ ...noInteractive, "3.9": pass("3.9") });
    expect(before.overall_score).toBe(100);
    expect(after.overall_score ?? 0).toBeLessThan(before.overall_score ?? 0);
  });
});

describe("review: a timeout of our own probe", () => {
  it("does not remove the score of a site whose only interface is an MCP server", () => {
    const result = score({ "4.20": notMeasured("4.20") }, ["website", "mcp"]);
    expect(result.outcome).toEqual({ status: "scored", reason: null });
    expect(result.overall_score).not.toBeNull();
  });

  // Accepted consequence of rule R4: a timeout of our probe is not measured
  // and never counts as a fail, so a server that does not answer in time
  // scores like a server without that check.
  it("scores a hanging MCP server as not measured, not as a fail (rule R4)", () => {
    const answersWithError = score({ "4.20": fail("4.20") }, ["website", "api", "mcp"]);
    const hangs = score({ "4.20": notMeasured("4.20") }, ["website", "api", "mcp"]);
    expect(answersWithError.overall_score).toBe(96);
    expect(hangs.overall_score ?? 0).toBeGreaterThan(answersWithError.overall_score ?? 0);
  });

  it("never scores a not-measured interactive checkpoint lower than a failed one", () => {
    const others = {
      "3.10": skip("3.10"),
      "3.11": skip("3.11"),
      "3.13": skip("3.13"),
      "3.15": skip("3.15"),
      "1.2": fail("1.2"),
      "1.5": fail("1.5"),
      "1.1": fail("1.1"),
      "1.3": fail("1.3"),
      "3.2": fail("3.2"),
      "3.12": fail("3.12"),
      "2.3": fail("2.3"),
    };
    const failed = score({ ...others, "3.9": fail("3.9") });
    const timedOut = score({ ...others, "3.9": notMeasured("3.9") });
    expect(failed.overall_score).not.toBeNull();
    expect(timedOut.overall_score ?? 0).toBeGreaterThanOrEqual(failed.overall_score ?? 0);
  });
});

describe("review: the access gate", () => {
  it("does not score a scan whose gate checkpoint has no measured result", () => {
    expect(score({ "1.8": skip("1.8") }).outcome.status).not.toBe("scored");
    expect(score({ "1.8": notMeasured("1.8") }).outcome.status).not.toBe("scored");
  });
});

describe("review: the contract of a checkpoint (rule 7)", () => {
  it("rejects a status that contradicts the share", () => {
    const failWithFullScore = { ...pass("3.1", 20), status: "fail" as const };
    const passWithoutScore = { ...fail("1.2", 20), status: "pass" as const };
    expect(score({ "3.1": failWithFullScore }).outcome.status).toBe("incomplete");
    expect(score({ "1.2": passWithoutScore }).outcome.status).toBe("incomplete");
  });
});

describe("review: the profiles", () => {
  it("gives no API and tool readiness score to a site without an interface", () => {
    const profile = score({}, ["website"]).profiles.api_tool_readiness;
    expect(profile).toEqual({ state: "not_applicable", score: null, grade: null });
  });

  it("does not grade API and tool readiness F from robots.txt alone", () => {
    const profile = score({ "1.2": fail("1.2") }, ["website"]).profiles.api_tool_readiness;
    expect(profile.grade).toBeNull();
  });
});

describe("review: the score impact of an action (rule 14)", () => {
  it("gives for 3.1 the headline that the scan gets when 3.1 passes", () => {
    const failing = {
      "3.1": fail("3.1", 20),
      "3.9": fail("3.9"),
      "3.13": fail("3.13"),
      "3.14": fail("3.14"),
    };
    const impact = headlineImpact(version202701, evidence(failing), ["website"], "3.1");
    const real = score({ ...failing, "3.1": pass("3.1", 20) });
    expect(impact?.score_after).toBe(real.overall_score);
  });
});

describe("review: a scan without a headline has no grade in a category (rules 3, 7 and 9)", () => {
  const grades = (result: ReturnType<typeof score>): ReadonlyArray<string | null> =>
    Arr.map(result.categories, (category) => category.grade);

  it("gives no category grade to a not measurable scan", () => {
    const result = score({ "1.8": fail("1.8", 10, "bot_access_challenge") });
    expect(result.outcome.status).toBe("not_measurable");
    expect(grades(result)).toEqual([null, null, null, null]);
  });

  it("makes a headline category unavailable when a checker of its checkpoints failed", () => {
    // The structured data checker crashed: Readable content lacks 7 of its 14 checkpoints.
    const input = Arr.map(evidence(), (category) =>
      category.category === "structured_data"
        ? {
            ...category,
            checkpoints: [{ id: "2.error", status: "fail", score: 0, max_score: 1 }],
          }
        : category,
    );
    const result = scoreHeadline(version202701, input, ["website"]);
    expect(result.outcome).toEqual({ status: "incomplete", reason: "checker_failed" });
    const content = Arr.findFirst(result.categories, (entry) => entry.id === "readable_content");
    expect(content._tag === "Some" && content.value).toMatchObject({
      state: "unavailable",
      percentage: null,
      grade: null,
      max_score: null,
    });
  });
});
