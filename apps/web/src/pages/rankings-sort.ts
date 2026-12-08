/**
 * The choices of the sort select of the rankings filter form. The client form and the redirect
 * of a form without JavaScript both read them, so this module imports no UI code.
 */
import { type RankingsParams, type SortId, SORTS } from "@isagentready/rankings-page/params";

/**
 * A choice of the sort select. `category: true` is the order by the category of the view: the
 * select shows it only on a category view, with the label of the category. It keeps the sort of
 * the view, so the sort applies again when the visitor removes the category.
 */
export interface SortChoice {
  readonly sort: SortId;
  readonly category: boolean;
}

const CATEGORY_PREFIX = "category:";

/** The value of a choice in the select: the sort, or `category:<sort>`. */
export const sortChoiceValue = (choice: SortChoice): string =>
  choice.category ? `${CATEGORY_PREFIX}${choice.sort}` : choice.sort;

/** A choice of the sort select from the form data, or null for an unknown value. */
export const parseSortChoice = (value: string): SortChoice | null => {
  const category = value.startsWith(CATEGORY_PREFIX);
  const raw = category ? value.slice(CATEGORY_PREFIX.length) : value;
  const sort = SORTS.find((id) => id === raw);
  return sort === undefined ? null : { sort, category };
};

/** The choice that the sort select shows for a view. */
export const sortChoice = (params: RankingsParams): SortChoice => ({
  sort: params.sort,
  category: params.category !== null,
});

/** The industry and the parameters of a view, as the filter form gives them. */
export interface FormView {
  readonly industry: string | null;
  readonly params: RankingsParams;
}

/** Whether two states of the filter form give the same list. */
export const sameFilters = (left: FormView, right: FormView): boolean =>
  left.industry === right.industry &&
  left.params.search === right.params.search &&
  left.params.grade === right.params.grade &&
  left.params.sort === right.params.sort &&
  left.params.category === right.params.category;
