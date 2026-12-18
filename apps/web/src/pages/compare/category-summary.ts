/** The texts of a category row. */
import { m } from "@isagentready/i18n";
import type {
  CategoryPair,
  CheckpointSide,
  CompareResult,
} from "@isagentready/rankings-page/compare-model";
import { stepDesign } from "../scan/report-copy.ts";
import { checkpointEdge } from "./outcome.ts";

type Key = "a" | "b";

const stateOf = (view: CompareResult, key: Key, id: string): string | undefined =>
  view[key].composition?.find((category) => category.id === id)?.state;

/** The reason that a category has no score on a side. */
const missingScore = (pair: CategoryPair, view: CompareResult): string => {
  const missing = (["a", "b"] as const).filter((key) => pair[key] === null);
  const noInterface =
    pair.id === "agent_interfaces" &&
    missing.every((key) => stateOf(view, key, pair.id) === "not_applicable");
  const [only] = missing;
  if (missing.length === 2 || only === undefined) {
    return noInterface
      ? m.web_no_public_agent_interface_on_either_b8761004()
      : m.web_no_score_for_this_category_on_e93023a6();
  }
  const { domain } = view[only];
  return noInterface
    ? m.web_no_public_agent_interface_on_domain_7e9d294b({ domain })
    : m.web_no_score_for_this_category_on_3eda7119({ domain });
};

const isMeasured = (side: CheckpointSide | null): boolean =>
  side !== null && side.status !== "not_measured";

const leadText = (a: number, b: number): string => {
  if (a > 0 && b > 0) return m.web_a_is_ahead_in_a_b_a292933b({ a: String(a), b: String(b) });
  if (a > 0) return m.web_a_is_ahead_in_a_e00e3ca6({ a: String(a) });
  return b > 0
    ? m.web_b_is_ahead_in_b_23b17d56({ b: String(b) })
    : m.web_neither_side_is_ahead_be6c984c();
};

const unmeasuredTexts = (pair: CategoryPair): ReadonlyArray<string> =>
  (["a", "b"] as const).flatMap((key) => {
    const count = pair.checkpoints.filter((checkpoint) => !isMeasured(checkpoint[key])).length;
    return count === 0
      ? []
      : [m.web_count_is_not_measured_on_side_1d8bc625({ count, side: key.toUpperCase() })];
  });

export const categorySummary = (pair: CategoryPair, view: CompareResult): string => {
  if (pair.a === null || pair.b === null) return missingScore(pair, view);
  if (pair.checkpoints.length === 0) return m.web_no_paired_checkpoints_in_this_category_6475d291();
  const edges = pair.checkpoints.map(checkpointEdge);
  return [
    m.web_count_checkpoint_5c732309({ count: pair.checkpoints.length }),
    leadText(
      edges.filter((edge) => edge === "a").length,
      edges.filter((edge) => edge === "b").length,
    ),
    ...unmeasuredTexts(pair),
  ].join(" ");
};

const steps: Readonly<Record<string, () => string>> = {
  access_discovery: stepDesign.find.label,
  readable_content: stepDesign.read.label,
  interaction: stepDesign.act.label,
  agent_interfaces: () => m.web_step_conditional_f8ccb630({ step: stepDesign.act.label() }),
};

/** The step of an agent that a category belongs to. An earlier methodology has no steps. */
export const categoryStep = (pair: CategoryPair): string | null => steps[pair.id]?.() ?? null;

/** The pill of a category without two scores. */
export const missingPill = (pair: CategoryPair, view: CompareResult): string => {
  const one = (pair.a === null) !== (pair.b === null);
  return one && view.a.composition !== undefined
    ? m.web_reweighted_f4f4fdbb()
    : m.web_not_comparable_df323644();
};
