/**
 * Port of `Isagentready.Scanning.Taxonomy`: the stable slugs of the ranking
 * industries and the scan categories.
 *
 * The labels are the English Gettext message ids of the default domain. The
 * caller translates them, as `messages.ts` does for the scanner domain.
 */
import * as Arr from "effect/Array";
import type { CategoryId } from "./checkpoint.ts";
import { elixirMapEntries } from "./elixir.ts";

/** `@industry_slugs`: the URL slug and the stored industry name. */
const industrySlugs: ReadonlyMap<string, string> = new Map([
  ["e-commerce", "E-commerce"],
  ["news", "News"],
  ["tech", "Tech"],
  ["education", "Education"],
  ["government", "Government"],
  ["finance", "Finance"],
  ["telecom", "Telecom"],
  ["travel", "Travel"],
  ["logistics", "Logistics"],
  ["weather", "Weather"],
  ["real-estate", "Real Estate"],
  ["health", "Health"],
  ["energy", "Energy"],
  ["food", "Food"],
  ["sports", "Sports"],
  ["jobs", "Jobs"],
  ["culture", "Culture"],
  ["entertainment", "Entertainment"],
  ["insurance", "Insurance"],
  ["utilities", "Utilities"],
]);

const industryNameToSlug: ReadonlyMap<string, string> = new Map(
  Arr.map([...industrySlugs.entries()], ([slug, name]) => [name, slug] as const),
);

/** `@category_slug_to_atom`: the public category slug and the stored category. */
const categorySlugs: ReadonlyMap<string, CategoryId> = new Map([
  ["discovery", "discovery"],
  ["search", "structured_data"],
  ["semantics", "semantics"],
  ["protocols", "agent_protocols"],
  ["security", "security"],
]);

const categoryToSlug: ReadonlyMap<string, string> = new Map(
  Arr.map([...categorySlugs.entries()], ([slug, category]) => [category, slug] as const),
);

/** Translates a message id of the default domain. The default returns the English text. */
export type Translate = (msgid: string) => string;

const english: Translate = (msgid) => msgid;

/** `industry_slug_to_db/1`. */
export const industrySlugToName = (slug: string): string | null => industrySlugs.get(slug) ?? null;

/** `industry_db_to_slug/1`. */
export const industryNameToSlugOf = (name: string): string | null =>
  industryNameToSlug.get(name) ?? null;

/** `industry_label/1`: the label of a slug. An unknown slug gives its stored name or itself. */
export const industryLabel = (slug: unknown, translate: Translate = english): string | null => {
  if (typeof slug !== "string") {
    return null;
  }
  const name = industrySlugs.get(slug);
  return name === undefined ? slug : translate(name);
};

/**
 * `all_industries/0`: `[slug, label]` pairs, sorted by the translated label
 * in byte order. Equal labels keep the slug order of the Elixir map.
 */
export const allIndustries = (
  translate: Translate = english,
): ReadonlyArray<readonly [string, string]> =>
  Arr.map(
    elixirMapEntries(
      Arr.map(
        elixirMapEntries(industrySlugs),
        ([slug]) => [industryLabel(slug, translate) ?? slug, slug] as const,
      ),
    ),
    ([label, slug]) => [slug, label] as const,
  );

/** `category_slug_to_atom/1`. */
export const categorySlugToId = (slug: string): CategoryId | null =>
  categorySlugs.get(slug) ?? null;

/** `category_atom_to_slug/1`. */
export const categoryIdToSlug = (category: string): string | null =>
  categoryToSlug.get(category) ?? null;

/** `category_label/1`: the label of a stored category, or `null`. */
export const categoryLabel = (category: unknown, translate: Translate = english): string | null => {
  switch (category) {
    case "discovery":
      return translate("AI Content Discovery");
    case "structured_data":
      return translate("AI Search Signals");
    case "semantics":
      return translate("Content & Semantics");
    case "agent_protocols":
      return translate("Agent Protocols");
    case "security":
      return translate("Security & Trust");
    default:
      return null;
  }
};
