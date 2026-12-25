/**
 * The order of issues across contract 4.0 reports and views.
 *
 * Site reports, page reports and PDF reports order by exact score delta,
 * then by potential gain, then by stable id.
 * The scan page orders by the shown score delta, then by potential gain,
 * then by stable id.
 */
import * as Order from "effect/Order";
import type { IssueV4 } from "./report-v4.ts";

type FixOrderIssue = Pick<typeof IssueV4.Type, "checkpoint_id" | "potential_gain" | "score_impact">;

const byPotentialGain: Order.Order<FixOrderIssue> = Order.combine(
  Order.mapInput(Order.flip(Order.Number), (issue: FixOrderIssue) => issue.potential_gain),
  Order.mapInput(Order.String, (issue: FixOrderIssue) => issue.checkpoint_id),
);

/** Issues by exact score delta, highest first, then by potential gain, then by stable id. */
export const byExactImpact: Order.Order<FixOrderIssue> = Order.combine(
  Order.mapInput(
    Order.flip(Order.Number),
    (issue: FixOrderIssue) => issue.score_impact?.exact_score_delta ?? 0,
  ),
  byPotentialGain,
);

/** Issues by shown score delta (non-negative), highest first, then by potential gain, then by stable id. */
export const byShownGain: Order.Order<FixOrderIssue> = Order.combine(
  Order.mapInput(Order.flip(Order.Number), (issue: FixOrderIssue) =>
    Math.max(0, issue.score_impact?.score_delta ?? 0),
  ),
  byPotentialGain,
);
