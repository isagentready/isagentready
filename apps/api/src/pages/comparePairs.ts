import type { CategoryPair, CompareResult } from "@isagentready/rankings-page/compare-model";
import * as Arr from "effect/Array";

export const MAX_DETAIL_LENGTH = 2_000;

export const boundedText = (text: string | null, limit: number): string | null =>
  text === null ? null : Arr.join(Arr.take(Array.from(text), limit), "");

export const categoryWins = (categories: ReadonlyArray<CategoryPair>): CompareResult["wins"] => {
  const wins = { a: 0, b: 0, tied: 0 };
  for (const { a, b } of categories) {
    if (a !== null && b !== null) wins[a === b ? "tied" : a > b ? "a" : "b"]++;
  }
  return wins;
};
