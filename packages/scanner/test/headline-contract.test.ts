/**
 * The scoring of methodology `2027-01` at the edges of its contract: the
 * evidence rules (R2, R6, R11), the measurement of a checkpoint (R4), the
 * states of a category (R5, R7) and the published values of each
 * checkpoint, bonus and profile. A mutation run found each case without a
 * test.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import { headlineImpact, scoreHeadline } from "../src/headline-scoring.ts";
import { checkpointJourneyStep, version202701 } from "../src/methodology-2027-01.ts";
import { methodologyRegistry } from "../src/methodology-registry.ts";
import { evidence, fail, notMeasured, partial, pass, skip } from "./support/headline.ts";

const website = ["website"];
type Input = ReturnType<typeof evidence>;

const score = (input: ReadonlyArray<unknown>, surfaces: ReadonlyArray<string> = website) =>
  scoreHeadline(version202701, input, surfaces);

const withCheckpoints = (
  input: Input,
  category: string,
  change: (checkpoints: Input[number]["checkpoints"]) => ReadonlyArray<unknown>,
): ReadonlyArray<unknown> =>
  Arr.map(input, (entry) =>
    entry.category === category ? { ...entry, checkpoints: change(entry.checkpoints) } : entry,
  );

const categoryOf = (result: ReturnType<typeof score>, id: string) =>
  Arr.findFirst(result.categories, (entry) => entry.id === id).pipe((found) =>
    found._tag === "Some" ? found.value : undefined,
  );

const checkpointOf = (result: ReturnType<typeof score>, id: string) =>
  Arr.findFirst(result.checkpoints, (entry) => entry.id === id).pipe((found) =>
    found._tag === "Some" ? found.value : undefined,
  );

const skipAll = (ids: ReadonlyArray<string>): Readonly<Record<string, ReturnType<typeof skip>>> =>
  Rec.fromEntries(Arr.map(ids, (id) => [id, skip(id)] as const));

const idsOf = (predicate: (role: string, category: string | null) => boolean) =>
  Arr.flatMap(version202701.checkpoints, (checkpoint) =>
    predicate(checkpoint.role, checkpoint.category) ? [checkpoint.id] : [],
  );

describe("2027-01: the points of a checkpoint (rule R2)", () => {
  it("refuses a negative, a broken and a text score or maximum", () => {
    const cases: ReadonlyArray<unknown> = [
      { ...partial("1.2", 5, 10), score: -1 },
      { ...partial("1.2", 5, 10), score: 2.5 },
      { ...partial("1.2", 0, 10), max_score: "10" },
    ];
    for (const broken of cases) {
      const input = withCheckpoints(evidence({ "1.2": undefined }), "discovery", (checkpoints) => [
        ...checkpoints,
        broken,
      ]);
      expect(score(input).diagnostics).toEqual([
        { category: "discovery", checkpoint_id: "1.2", reason: "invalid_points" },
      ]);
    }
  });

  it("refuses a pass or a fail without points for a checkpoint with points", () => {
    expect(score(evidence({ "1.2": fail("1.2", 0) })).diagnostics).toEqual([
      { category: "discovery", checkpoint_id: "1.2", reason: "invalid_points" },
    ]);
  });

  it("names a status that contradicts the share", () => {
    expect(score(evidence({ "3.1": { ...pass("3.1", 20), status: "fail" } })).diagnostics).toEqual([
      { category: "semantics", checkpoint_id: "3.1", reason: "invalid_status" },
    ]);
  });
});

describe("2027-01: the checkpoint set of a category (rule R6)", () => {
  it("reads the id of a stored checkpoint from `checkpoint_id`", () => {
    const stored = Arr.map(evidence(), (entry) => ({
      ...entry,
      checkpoints: Arr.map(entry.checkpoints, ({ id, ...rest }) => ({
        ...rest,
        checkpoint_id: id,
      })),
    }));
    expect(score(stored).outcome).toEqual({ status: "scored", reason: null });
    expect(score(stored).overall_score).toBe(100);
  });

  it("refuses a checkpoint in the category of another checker", () => {
    const moved = withCheckpoints(evidence({ "3.1": undefined }), "discovery", (checkpoints) => [
      ...checkpoints,
      pass("3.1", 20),
    ]);
    expect(score(moved).diagnostics).toEqual([
      { category: "discovery", checkpoint_id: "3.1", reason: "checkpoint_category_mismatch" },
    ]);
  });

  it("names a repeated evidence category, also in the published score components", () => {
    const input = evidence();
    const repeated = [...input, ...Arr.filter(input, (entry) => entry.category === "discovery")];
    expect(score(repeated).diagnostics).toEqual([
      { category: "discovery", checkpoint_id: null, reason: "duplicate_category" },
    ]);
    const components = methodologyRegistry.rules("2027-01")?.scoreScan(repeated, website);
    expect(components?.score_components.stable_core.duplicate_categories).toEqual(["discovery"]);
  });

  it("reports a missing checkpoint next to another diagnostic of its category", () => {
    const input = withCheckpoints(evidence({ "1.5": undefined }), "discovery", (checkpoints) => [
      ...checkpoints,
      pass("9.9"),
    ]);
    expect(score(input).diagnostics).toEqual([
      { category: "discovery", checkpoint_id: "1.5", reason: "missing_checkpoint_evidence" },
      { category: "discovery", checkpoint_id: "9.9", reason: "unknown_checkpoint_id" },
    ]);
  });
});

describe("2027-01: the order of the diagnostics (rule R11)", () => {
  it("sorts by checkpoint id inside a category, with a diagnostic without an id first", () => {
    const input = withCheckpoints(evidence(), "discovery", (checkpoints) => [
      ...checkpoints,
      { status: "pass", score: 1, max_score: 1 },
      pass("9.1"),
      pass("9.2"),
    ]);
    expect(Arr.map(score(input).diagnostics, (entry) => entry.checkpoint_id)).toEqual([
      null,
      "9.1",
      "9.2",
    ]);
  });
});

describe("2027-01: the measurement of a checkpoint (rule R4)", () => {
  it("does not count a skip with another reason code as not measured", () => {
    const result = score(evidence({ "1.3": skip("1.3", "sitemap_not_found") }));
    expect(checkpointOf(result, "1.3")?.measurement).toBe("not_applicable");
    expect(categoryOf(result, "access_discovery")?.not_measured_points).toBe(0);
  });

  it.each(["not_measured_timeout", "not_measured_unstable_response", "not_measured_unsupported"])(
    "counts a skip with %s as not measured",
    (reason) => {
      const result = score(evidence({ "1.3": skip("1.3", reason) }));
      expect(checkpointOf(result, "1.3")?.measurement).toBe("not_measured");
      expect(categoryOf(result, "access_discovery")?.not_measured_points).toBeGreaterThan(0);
    },
  );

  it("marks a checkpoint of an undetected surface as not applicable", () => {
    expect(checkpointOf(score(evidence()), "4.5")?.measurement).toBe("not_applicable");
  });
});

describe("2027-01: the state of a category (rules R5 and R7)", () => {
  it("keeps a category that no failed checker supplies out of the failure", () => {
    const input = withCheckpoints(evidence(), "semantics", () => [fail("3.error", 1)]);
    const result = score(input);
    expect(result.outcome).toEqual({ status: "incomplete", reason: "checker_failed" });
    expect(categoryOf(result, "agent_interfaces")?.state).toBe("not_applicable");
  });

  it("gives an applied interface category without an applicable checkpoint no state of its own", () => {
    const interfaceIds = idsOf((_, category) => category === "agent_interfaces");
    const none = categoryOf(
      score(evidence(skipAll(interfaceIds)), ["website", "api"]),
      "agent_interfaces",
    );
    expect(none).toMatchObject({
      state: "not_applicable",
      not_measured_points: 0,
      unavailable_reason: null,
    });
    const timedOut = Rec.fromEntries(Arr.map(interfaceIds, (id) => [id, notMeasured(id)] as const));
    const unmeasured = score(evidence(timedOut), ["website", "api"]);
    expect(categoryOf(unmeasured, "agent_interfaces")).toMatchObject({
      state: "unavailable",
      not_measured_points: 45,
      unavailable_reason: "not_measured",
    });
    expect(unmeasured.outcome.status).toBe("scored");
  });

  it("gives no headline when no headline category applies", () => {
    const result = score(evidence(skipAll(idsOf((role) => role === "headline"))));
    expect(result.outcome).toEqual({ status: "incomplete", reason: "no_applicable_evidence" });
    expect(result.overall_score).toBeNull();
  });

  it("gives a skipped gate a contract violation", () => {
    expect(score(evidence({ "1.8": skip("1.8") })).outcome).toEqual({
      status: "incomplete",
      reason: "contract_violation",
    });
  });

  it("keeps a category that does not apply out of a scan without a headline", () => {
    const blocked = score(evidence({ "1.8": fail("1.8", 10, "bot_access_blocked") }));
    expect(categoryOf(blocked, "agent_interfaces")?.state).toBe("not_applicable");
  });
});

describe("2027-01: the published values of a checkpoint", () => {
  it("gives each role its share, points, earned points and applicability", () => {
    const result = score(
      evidence({
        "1.2": partial("1.2", 5, 10),
        "1.4": partial("1.4", 1, 2),
        "1.6": skip("1.6"),
        "1.15": { ...skip("1.15"), max_score: 5 },
        "4.1": { ...pass("4.1"), score: 0, max_score: 0 },
        "5.1": pass("5.1"),
      }),
    );
    const published = (id: string) => {
      const entry = checkpointOf(result, id);
      return entry === undefined
        ? undefined
        : [entry.share, entry.points, entry.earned, entry.measurement, entry.applicable];
    };
    expect(published("1.2")).toEqual([0.5, 20, 10, "measured", true]);
    expect(published("1.4")).toEqual([0.5, 15, 8, "measured", true]);
    expect(published("1.6")).toEqual([null, 10, null, "not_applicable", false]);
    expect(published("1.15")).toEqual([null, 10, null, "not_applicable", false]);
    expect(published("4.1")).toEqual([null, null, null, "measured", false]);
    expect(published("5.1")).toEqual([1, null, null, "measured", false]);
  });

  it("does not count a measured checkpoint of a category that does not apply", () => {
    const result = score(evidence({ "3.1": fail("3.1", 20) }));
    expect(categoryOf(result, "interaction")?.state).toBe("not_applicable");
    expect(checkpointOf(result, "3.13")).toMatchObject({
      measurement: "measured",
      applicable: false,
    });
  });

  it("counts every measured headline category in the published score components", () => {
    const components = methodologyRegistry.rules("2027-01")?.scoreScan(evidence(), website);
    expect(components?.score_components.stable_core.measured_categories).toBe(4);
  });
});

describe("2027-01: the bonus adoption", () => {
  it("has no percentage when no bonus checkpoint applies", () => {
    const input = evidence(skipAll(idsOf((role) => role === "bonus")));
    expect(score(input).bonus).toEqual({ adoption_percentage: null, earned: 0, points: 0 });
    const components = methodologyRegistry.rules("2027-01")?.scoreScan(input, website);
    expect(components?.score_components.emerging.applicable).toBe(false);
  });
});

describe("2027-01: the profiles", () => {
  it("leaves the checkpoints of a category that does not apply out of a profile", () => {
    const result = score(
      evidence({
        "3.9": skip("3.9"),
        "3.10": skip("3.10"),
        "3.11": skip("3.11"),
        "3.13": skip("3.13"),
        "3.15": skip("3.15"),
        "3.14": fail("3.14"),
      }),
    );
    expect(categoryOf(result, "interaction")?.state).toBe("not_applicable");
    expect(result.profiles.browser_agent_usability).toEqual({
      state: "scored",
      score: 100,
      grade: "A",
    });
  });

  it.each(["1.5", "1.2", "3.1", "3.2", "3.12", "ia.semantic-structure", "3.5", "3.7", "3.9"])(
    "counts a fail of %s against browser agent usability",
    (id) => {
      const result = score(evidence({ [id]: fail(id) }));
      expect(result.profiles.browser_agent_usability.score).toBeLessThan(100);
    },
  );

  it("counts a fail of an access checkpoint against AI search visibility", () => {
    expect(
      score(evidence({ "1.3": fail("1.3") })).profiles.ai_search_visibility.score,
    ).toBeLessThan(100);
  });

  it("counts a fail of 1.2 against API and tool readiness", () => {
    const result = score(evidence({ "1.2": fail("1.2") }), ["website", "api"]);
    expect(result.profiles.api_tool_readiness.score).toBeLessThan(100);
  });

  it("gives a profile without an applicable checkpoint no score", () => {
    const browser = ["1.5", "1.2", "3.1", "3.2", "3.12", "ia.semantic-structure", "3.5", "3.7"];
    const result = score(evidence(skipAll(browser)));
    expect(result.outcome.status).toBe("scored");
    expect(result.profiles.browser_agent_usability).toEqual({
      state: "not_applicable",
      score: null,
      grade: null,
    });
  });

  it("scores API and tool readiness for a site with an interface", () => {
    expect(score(evidence(), ["website", "api"]).profiles.api_tool_readiness).toEqual({
      state: "scored",
      score: 100,
      grade: "A",
    });
  });
});

describe("2027-01: the interaction category", () => {
  const interactive = ["3.9", "3.10", "3.11", "3.13", "3.15"];

  it.each(interactive)("applies when %s is the only measured interactive checkpoint", (id) => {
    const others = skipAll(Arr.filter(interactive, (other) => other !== id));
    expect(categoryOf(score(evidence(others)), "interaction")?.state).toBe("scored");
  });
});

describe("2027-01: the journey step of a checkpoint", () => {
  it("follows the headline category of the checkpoint, its stable id or a legacy id", () => {
    const interfaceIds = idsOf((_, category) => category === "agent_interfaces");
    expect(Arr.map(["1.2", "3.2", "3.9"], (id) => checkpointJourneyStep(id))).toEqual([
      "find",
      "read",
      "act",
    ]);
    expect(Arr.map(interfaceIds, (id) => checkpointJourneyStep(id, "find"))).toEqual(
      Arr.map(interfaceIds, () => "act"),
    );
    expect(checkpointJourneyStep("ia.semantic-structure", "act")).toBe("read");
    expect(checkpointJourneyStep("3.4", "act")).toBe("read");
  });

  it("falls back to the catalog stage of a checkpoint outside the headline", () => {
    expect(
      Arr.map(["find", "read", "act", "other", null, undefined], (stage) =>
        checkpointJourneyStep("4.1", stage),
      ),
    ).toEqual(["find", "read", "act", null, null, null]);
  });
});

describe("2027-01: the score impact of a checkpoint", () => {
  it("is null for a checkpoint that the scan does not hold", () => {
    expect(headlineImpact(version202701, evidence(), website, "9.9")).toBeNull();
    expect(headlineImpact(version202701, evidence(), website, "te.2")).toBeNull();
  });
});
