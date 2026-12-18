/**
 * The category color tones of the design system. This module imports nothing, so the
 * rendering package can read the same table for the PDF report.
 */

/** The five color tones of the scanner categories. Each has a `--color-cat-<tone>` token. */
export type CategoryTone = "discovery" | "search" | "protocols" | "semantics" | "security";

/** The scored categories of methodology 2027-01, by the slug of the rankings filter. */
export type HeadlineCategory =
  | "access-discovery"
  | "readable-content"
  | "interaction"
  | "agent-interfaces";

/**
 * The color tone of each category of methodology 2027-01. This table is the one place that
 * maps them. The color reuses the token of the closest category of the earlier methodology.
 */
export const headlineCategoryTones: Readonly<Record<HeadlineCategory, CategoryTone>> = {
  "access-discovery": "discovery",
  "readable-content": "semantics",
  interaction: "search",
  "agent-interfaces": "protocols",
};

/**
 * The print colors of each tone, for a document on white.
 * - `color`: the dark theme value of the `--color-cat-<tone>` token (the accessible Paper hue).
 *   `test/category-tones.test.ts` compares it with the stylesheet.
 * - `background`: a light tint of the Paper category color, at about 8 % on white.
 */
export const categoryTonePrintHex: Readonly<
  Record<CategoryTone, { readonly color: string; readonly background: string }>
> = {
  discovery: { color: "#6B83FB", background: "#F1F2FC" },
  search: { color: "#55B7CF", background: "#EBF1F4" },
  protocols: { color: "#D4A843", background: "#F6F1EB" },
  semantics: { color: "#2DD4A8", background: "#ECF4F1" },
  security: { color: "#E05A4A", background: "#F8EDEC" },
};
