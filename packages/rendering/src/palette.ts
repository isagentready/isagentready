/**
 * The colors of the report and the OG image. Port of the color helpers of
 * `IsagentreadyWeb.ReportHTML` and `OgImageGenerator`. Each color is a
 * constant: no value from a scanned site chooses a color.
 */
import {
  categoryTonePrintHex,
  type HeadlineCategory,
  headlineCategoryTones,
} from "@isagentready/ui/category-tones";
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

/** The tone of a score of a report older than contract 4.0. */
export const scoreTone = (score: number): "high" | "mid" | "low" =>
  score >= 70 ? "high" : score >= 40 ? "mid" : "low";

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

type HeadlineCategoryId =
  | "access_discovery"
  | "readable_content"
  | "interaction"
  | "agent_interfaces";

/** The design system slug of a headline category id: `agent_interfaces` is `agent-interfaces`. */
const headlineSlugs: Readonly<Record<HeadlineCategoryId, HeadlineCategory>> = {
  access_discovery: "access-discovery",
  readable_content: "readable-content",
  interaction: "interaction",
  agent_interfaces: "agent-interfaces",
};

const headlinePrintColors = (
  field: "color" | "background",
): Readonly<Record<HeadlineCategoryId, string>> => {
  const of = (id: HeadlineCategoryId): string =>
    categoryTonePrintHex[headlineCategoryTones[headlineSlugs[id]]][field];
  return {
    access_discovery: of("access_discovery"),
    readable_content: of("readable_content"),
    interaction: of("interaction"),
    agent_interfaces: of("agent_interfaces"),
  };
};

/**
 * The color of each headline category of report 4.0. The tone comes from the design system
 * table `headlineCategoryTones`, so the PDF uses the colors of the result view.
 */
export const headlineCategoryHex: Readonly<Record<HeadlineCategoryId, string>> =
  headlinePrintColors("color");

/** The background of each headline category of report 4.0: a light tint of the color. */
export const headlineCategoryBgHex: Readonly<Record<HeadlineCategoryId, string>> =
  headlinePrintColors("background");

/** The ink color of the white side of the 4.0 OG card, from the text-ink token. */
export const GRADE_PANEL_INK = "#16181F";

/** The muted text color of the white side of the 4.0 OG card, from the text-muted token. */
export const GRADE_PANEL_MUTED = "#525660";

/** The white of the 4.0 OG card background and its grade panel text. */
export const GRADE_PANEL_WHITE = "#FFFFFF";

/**
 * The colors of the solid grade panel of the 4.0 OG card. The values are the
 * WCAG AA grade text tokens: white text passes 4.5:1 on each of them.
 */
export const gradePanelHex: Readonly<Record<"high" | "mid" | "low" | "none", string>> = {
  high: "#08695B",
  mid: "#8A5306",
  low: "#B02A2A",
  none: "#525660",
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
