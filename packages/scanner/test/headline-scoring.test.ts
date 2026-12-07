/**
 * The scoring of methodology `2027-01` (`headline-scoring.ts` with the data
 * of `methodology-2027-01.ts`). Each rule has a case; the cases marked "old
 * rule" fail under the scoring of `2026-10-30`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import { gradeIn, headlineImpact, scoreHeadline } from "../src/headline-scoring.ts";
import { version202701 } from "../src/methodology-2027-01.ts";
import { scoreScanWithMethodology } from "../src/methodology-registry.ts";
import * as Q from "../src/rational.ts";
import { evidence, fail, notMeasured, partial, pass, skip } from "./support/headline.ts";

const website = ["website"];
const score = (input: ReturnType<typeof evidence>, surfaces: ReadonlyArray<string> = website) =>
  scoreHeadline(version202701, input, surfaces);

const category = (result: ReturnType<typeof score>, id: string) =>
  Arr.findFirst(result.categories, (entry) => entry.id === id);

/** The interactive checkpoints skip: the interaction category does not apply. */
const noInteraction = {
  "3.9": skip("3.9"),
  "3.10": skip("3.10"),
  "3.11": skip("3.11"),
  "3.13": skip("3.13"),
  "3.15": skip("3.15"),
};

describe("methodology 2027-01: outcome", () => {
  it("scores a site where every checkpoint passes", () => {
    const result = score(evidence());
    expect(result.outcome).toEqual({ status: "scored", reason: null });
    expect(result.overall_score).toBe(100);
    expect(result.letter_grade).toBe("A");
    expect(Arr.map(result.categories, (entry) => [entry.id, entry.state])).toEqual([
      ["access_discovery", "scored"],
      ["readable_content", "scored"],
      ["interaction", "scored"],
      ["agent_interfaces", "not_applicable"],
    ]);
  });

  it("gives a bot challenge on the homepage no score, no grade and no profile (D1)", () => {
    const result = score(evidence({ "1.8": fail("1.8", 15, "bot_access_challenge") }));
    expect(result.outcome).toEqual({ status: "not_measurable", reason: "access_challenge" });
    expect(result.overall_score).toBeNull();
    expect(result.letter_grade).toBeNull();
    expect(result.bonus.adoption_percentage).toBeNull();
    expect(result.profiles.ai_search_visibility.state).toBe("unavailable");
  });

  it("names a block and another error of the gate", () => {
    expect(score(evidence({ "1.8": fail("1.8", 15, "bot_access_blocked") })).outcome.reason).toBe(
      "access_blocked",
    );
    expect(score(evidence({ "1.8": fail("1.8", 15, "page_unreachable") })).outcome.reason).toBe(
      "access_error",
    );
  });

  it("makes a scan with a failed checker incomplete", () => {
    const input = evidence({ "5.1": undefined });
    const security = Arr.map(input, (entry) =>
      entry.category === "security" ? { ...entry, checkpoints: [fail("5.error", 1)] } : entry,
    );
    const result = score(security);
    expect(result.outcome).toEqual({ status: "incomplete", reason: "checker_failed" });
    expect(result.overall_score).toBeNull();
  });

  it("refuses a score above the maximum (old rule: the score counted)", () => {
    const broken = evidence({ "1.2": { ...pass("1.2"), score: 30, max_score: 10 } });
    expect(score(broken).outcome).toEqual({ status: "incomplete", reason: "contract_violation" });
    expect(score(broken).diagnostics).toEqual([
      { category: "discovery", checkpoint_id: "1.2", reason: "invalid_points" },
    ]);
  });

  it("refuses a missing, a duplicate and a foreign checkpoint (rule 8)", () => {
    expect(score(evidence({ "1.3": undefined })).diagnostics).toEqual([
      { category: "discovery", checkpoint_id: "1.3", reason: "missing_checkpoint_evidence" },
    ]);
    const duplicate = Arr.map(evidence(), (entry) =>
      entry.category === "discovery"
        ? { ...entry, checkpoints: [...entry.checkpoints, pass("1.1")] }
        : entry,
    );
    expect(score(duplicate).diagnostics).toEqual([
      { category: "discovery", checkpoint_id: "1.1", reason: "duplicate_checkpoint_id" },
    ]);
    const foreign = Arr.map(evidence(), (entry) =>
      entry.category === "discovery"
        ? { ...entry, checkpoints: [...entry.checkpoints, pass("1.11")] }
        : entry,
    );
    expect(score(foreign).outcome.reason).toBe("contract_violation");
  });

  it("sorts the diagnostics by the category order of the version, then by id (rule 13)", () => {
    const result = score(evidence({ "5.9": undefined, "1.3": undefined, "1.13": undefined }));
    expect(Arr.map(result.diagnostics, (entry) => entry.checkpoint_id)).toEqual([
      "1.13",
      "1.3",
      "5.9",
    ]);
  });
});

describe("methodology 2027-01: categories", () => {
  it("leaves out the interaction category when 3.1 fails", () => {
    const result = score(evidence({ "3.1": fail("3.1", 20) }));
    expect(
      category(result, "interaction").pipe((found) => found._tag === "Some" && found.value.state),
    ).toBe("not_applicable");
  });

  it("does not apply the interaction category for 3.14 alone", () => {
    const result = score(evidence(noInteraction));
    expect(
      category(result, "interaction").pipe((found) => found._tag === "Some" && found.value.state),
    ).toBe("not_applicable");
  });

  it("applies agent interfaces when the site advertises an interface, and a broken one fails there", () => {
    const withApi = score(evidence({ "4.5": fail("4.5", 20) }), ["website", "api"]);
    const interfaces = category(withApi, "agent_interfaces");
    expect(interfaces._tag === "Some" && interfaces.value.state).toBe("scored");
    // 4.5 fails, 4.17, 4.19 and 4.22 pass: 25 of 45 points.
    expect(interfaces._tag === "Some" && interfaces.value.percentage).toBe(56);
    expect(withApi.overall_score).toBe(Q.percentage(Q.fraction(85 * 45 + 15 * 25, 100 * 45)));
  });

  it("applies the merged auth metadata only to a protected interface", () => {
    const open = score(evidence({ "ia.agent-auth-metadata": fail("ia.agent-auth-metadata") }), [
      "website",
      "mcp",
    ]);
    expect(open.overall_score).toBe(100);
    const protectedSite = score(
      evidence({ "ia.agent-auth-metadata": fail("ia.agent-auth-metadata") }),
      ["website", "auth", "mcp"],
    );
    expect(protectedSite.overall_score).toBeLessThan(100);
  });

  it("keeps a category with one not-measured checkpoint under the limit", () => {
    const result = score(evidence({ "1.3": notMeasured("1.3") }));
    expect(result.outcome.status).toBe("scored");
    const access = category(result, "access_discovery");
    expect(access._tag === "Some" && access.value.max_score).toBe(55);
    expect(access._tag === "Some" && access.value.not_measured_points).toBe(10);
  });

  it("makes the scan incomplete when not-measured points pass the limit (rule R5)", () => {
    const result = score(evidence({ "1.3": notMeasured("1.3"), "1.13": notMeasured("1.13") }));
    expect(result.outcome).toEqual({ status: "incomplete", reason: "not_measured" });
    const access = category(result, "access_discovery");
    expect(access._tag === "Some" && access.value.state).toBe("unavailable");
  });

  it("treats a plain skip as not applicable, not as not measured", () => {
    const result = score(evidence({ "1.3": skip("1.3"), "1.13": skip("1.13") }));
    expect(result.outcome.status).toBe("scored");
  });
});

describe("methodology 2027-01: arithmetic", () => {
  it("rounds an exact half up (old rule: binary floats can round it down)", () => {
    const input = evidence({
      ...noInteraction,
      "2.3": skip("2.3"),
      "2.7": skip("2.7"),
      "2.8": skip("2.8"),
      "3.7": skip("3.7"),
      "3.1": partial("3.1", 13, 20),
      "3.2": fail("3.2"),
      "3.12": fail("3.12"),
      "3.6": fail("3.6"),
      "ia.semantic-structure": fail("ia.semantic-structure"),
      "3.5": fail("3.5"),
      "ia.site-identity-schema": fail("ia.site-identity-schema"),
      "2.4": fail("2.4"),
      "2.6": fail("2.6"),
      "2.9": fail("2.9"),
    });
    const result = score(input);
    // Access 100 %, readable content 13 of 100 points: (35 + 35 * 0.13) / 70 = 56.5.
    expect(result.overall_score).toBe(57);
  });

  it("reserves 100 for an exact 100 in every percentage (rule 4)", () => {
    const result = score(evidence({ "3.1": partial("3.1", 999, 1000) }));
    expect(result.overall_score).toBe(99);
    const content = category(result, "readable_content");
    expect(content._tag === "Some" && content.value.percentage).toBe(99);
    expect(result.profiles.ai_search_visibility.score).toBe(99);
  });

  it("takes the points from the version, not from the checker (rule 6)", () => {
    const small = score(evidence({ "1.2": partial("1.2", 1, 2) }));
    const large = score(evidence({ "1.2": partial("1.2", 50, 100) }));
    expect(small.overall_score).toBe(large.overall_score);
  });

  it("uses five grade bands", () => {
    const bands = version202701.gradeBands;
    expect(
      Arr.map([100, 90, 89, 75, 74, 60, 59, 40, 39, 0], (value) => gradeIn(bands, value)),
    ).toEqual(["A", "A", "B", "B", "C", "C", "D", "D", "F", "F"]);
  });
});

describe("methodology 2027-01: score impact", () => {
  it("is null when the scan is not measurable (rule 14)", () => {
    const input = evidence({
      "1.8": fail("1.8", 15, "bot_access_blocked"),
      "1.2": fail("1.2", 20),
    });
    expect(headlineImpact(version202701, input, website, "1.2")).toBeNull();
  });

  it("gives the headline change of one fixed checkpoint", () => {
    const input = evidence({ "1.2": fail("1.2", 20) });
    const impact = headlineImpact(version202701, input, website, "1.2");
    // Access 45 of 65 points: (35 * 45 / 65 + 35 + 15) / 85.
    const before = Q.percentage(Q.fraction(35 * 45 + 50 * 65, 85 * 65));
    expect(impact).toEqual({ score_before: before, score_after: 100, score_delta: 100 - before });
    expect(before).toBe(87);
  });
});

describe("methodology 2027-01: the registry", () => {
  it("scores a 2027-01 scan through the registry with the headline result", () => {
    const result = scoreScanWithMethodology(evidence(), { methodologyVersion: "2027-01" });
    expect(Result.isSuccess(result)).toBe(true);
    const scored = Result.isSuccess(result) ? result.success : undefined;
    expect(scored?.overall_score).toBe(100);
    expect(scored?.headline?.outcome.status).toBe("scored");
    expect(Arr.map(scored?.categories ?? [], (entry) => entry.weight)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("methodology 2027-01: the content condition of interaction", () => {
  it("does not apply the interaction category when 3.1 is not measured", () => {
    const result = scoreHeadline(
      version202701,
      evidence({ "3.1": notMeasured("3.1"), "3.9": fail("3.9") }),
      ["website"],
    );
    const interaction = Arr.findFirst(result.categories, (entry) => entry.id === "interaction");
    expect(interaction._tag === "Some" && interaction.value.state).toBe("not_applicable");
  });
});
