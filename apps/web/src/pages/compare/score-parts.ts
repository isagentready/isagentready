/** The numbers of the 100-point composition of a score. */
import { m } from "@isagentready/i18n";
import type {
  CompareResult,
  CompositionCategory,
  SideResult,
} from "@isagentready/rankings-page/compare-model";
import { points } from "./outcome.ts";

export type Composition = {
  readonly side: SideResult;
  readonly categories: ReadonlyArray<CompositionCategory>;
};

/** Both sides with their composition. A comparison of an earlier contract has none. */
export const compositionsOf = (view: CompareResult): ReadonlyArray<Composition> =>
  view.a.composition === undefined || view.b.composition === undefined
    ? []
    : [
        { side: view.a, categories: view.a.composition },
        { side: view.b, categories: view.b.composition },
      ];

/** The points of the score that a category adds, before rounding. */
const earned = (category: CompositionCategory): number =>
  ((category.share ?? 0) * (category.percentage ?? 0)) / 100;

type ScorePart = {
  readonly id: CompositionCategory["id"];
  readonly label: string;
  /** The width of the segment on the scale of 100. */
  readonly exact: number;
  /** The number in the segment. */
  readonly shown: number;
};

export const scoreParts = (
  categories: ReadonlyArray<CompositionCategory>,
): ReadonlyArray<ScorePart> =>
  categories
    .filter((category) => category.state === "scored")
    .map((category) => ({
      id: category.id,
      label: category.label,
      exact: earned(category),
      shown: Math.round(earned(category)),
    }));

type ReweightValues = Parameters<typeof m.web_the_category_does_not_apply_so_502bf20f>[0];

const reweightText = (category: CompositionCategory, values: ReweightValues): string => {
  if (category.state === "unavailable")
    return m.web_the_category_was_not_measured_so_872b573f(values);
  return category.id === "agent_interfaces"
    ? m.web_no_public_agent_interface_was_found_77ce2053(values)
    : m.web_the_category_does_not_apply_so_502bf20f(values);
};

type ReweightNote = { readonly key: string; readonly lead: string; readonly text: string };

/** Why the categories of a site weigh more than in the methodology: one note per missing one. */
export const reweightNotes = (
  { side, categories }: Composition,
  locale: string,
): ReadonlyArray<ReweightNote> => {
  const scored = categories.filter((category) => category.state === "scored");
  const total = scored.reduce((sum, category) => sum + category.weight, 0);
  const shares = new Intl.ListFormat(locale, { type: "conjunction" }).format(
    scored.map((category) => `${category.weight}/${total}`),
  );
  const shown = scoreParts(categories)
    .map((part) => part.shown)
    .join(" + ");
  return categories
    .filter((category) => category.state !== "scored")
    .map((category) => ({
      key: `${side.domain}-${category.id}`,
      lead: m.web_category_excluded_for_domain_4ece645a({
        category: category.label,
        domain: side.domain,
      }),
      text: reweightText(category, {
        weight: String(category.weight),
        count: String(scored.length),
        shares,
        domain: side.domain,
        points: shown,
        score: String(points(side)),
      }),
    }));
};
