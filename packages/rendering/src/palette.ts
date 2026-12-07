/**
 * The colors of the report and the OG image. Port of the color helpers of
 * `IsagentreadyWeb.ReportHTML` and `OgImageGenerator`. Each color is a
 * constant: no value from a scanned site chooses a color.
 */
import * as Arr from "effect/Array";

/** The five scored categories in the canonical order of the report. */
export const CATEGORY_ORDER = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
] as const;

export type CategoryId = (typeof CATEGORY_ORDER)[number];

export const isCategoryId = (value: string): value is CategoryId =>
  Arr.some(CATEGORY_ORDER, (id) => id === value);

/** `ReportHTML.category_hex/1`. */
export const categoryHex: Readonly<Record<CategoryId, string>> = {
  discovery: "#8B7CF6",
  structured_data: "#5DADE2",
  semantics: "#2DD4A8",
  agent_protocols: "#FBBF24",
  security: "#E8614D",
};

/** `ReportHTML.category_bg_hex/1`. */
export const categoryBgHex: Readonly<Record<CategoryId, string>> = {
  discovery: "#F3F1FE",
  structured_data: "#EDF7FC",
  semantics: "#EDFDF8",
  agent_protocols: "#FFF9E6",
  security: "#FEF0EE",
};

export const NEUTRAL_HEX = "#8E887E";
export const NEUTRAL_BG_HEX = "#F8F7F5";
export const INK_HEX = "#1A1D23";

/** `ReportHTML.score_hex/1`: the vibrant color of a score band. */
export const scoreHex = (score: number | null): string => {
  if (score === null) {
    return NEUTRAL_HEX;
  }
  if (score >= 70) {
    return "#2DD4A8";
  }
  return score >= 40 ? "#FBBF24" : "#E8614D";
};

/** `ReportHTML.score_bg_hex/1`. */
export const scoreBgHex = (score: number | null): string => {
  if (score === null) {
    return NEUTRAL_BG_HEX;
  }
  if (score >= 70) {
    return "#EDFDF8";
  }
  return score >= 40 ? "#FFF9E6" : "#FEF0EE";
};

/** `ReportHTML.score_text_hex/1`: a dark band color with enough contrast on white. */
export const scoreTextHex = (score: number | null): string => {
  if (score === null) {
    return "#625D55";
  }
  if (score >= 70) {
    return "#0C7B6B";
  }
  return score >= 40 ? "#A16207" : "#C53030";
};

/**
 * The color of each headline category of report 4.0: the `--color-cat-*`
 * tokens of `packages/ui` (OKLCH converted to sRGB), so the PDF and the OG
 * image use the colors of the result view.
 */
export const headlineCategoryHex: Readonly<
  Record<"access_discovery" | "readable_content" | "interaction" | "agent_interfaces", string>
> = {
  access_discovery: "#6B83FB",
  readable_content: "#00CF9D",
  interaction: "#2AC4CC",
  agent_interfaces: "#F6B900",
};

/** The background of each headline category of report 4.0: the color at about 8 % on white. */
export const headlineCategoryBgHex: Readonly<
  Record<"access_discovery" | "readable_content" | "interaction" | "agent_interfaces", string>
> = {
  access_discovery: "#F0F3FF",
  readable_content: "#EBFBF6",
  interaction: "#ECF9FA",
  agent_interfaces: "#FEF8E6",
};

/** The colors of a score tone of report 4.0: the vivid color, a dark text color and a background. */
export const toneHex: Readonly<
  Record<
    "high" | "mid" | "low" | "none",
    { readonly vivid: string; readonly text: string; readonly bg: string }
  >
> = {
  high: { vivid: "#2DD4A8", text: "#0C7B6B", bg: "#EDFDF8" },
  mid: { vivid: "#FBBF24", text: "#A16207", bg: "#FFF9E6" },
  low: { vivid: "#E8614D", text: "#C53030", bg: "#FEF0EE" },
  none: { vivid: NEUTRAL_HEX, text: "#625D55", bg: NEUTRAL_BG_HEX },
};
