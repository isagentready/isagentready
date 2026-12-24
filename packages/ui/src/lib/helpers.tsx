/**
 * Shared helpers of the design system. A port of `IsagentreadyWeb.DesignSystem.Helpers`.
 */
import { getLocale, m } from "@isagentready/i18n";
import type { ReactNode } from "react";
import {
  type CategoryTone,
  type HeadlineCategory,
  headlineCategoryTones,
} from "../tokens/category-tones.ts";

export type { CategoryTone, HeadlineCategory };

/** Formats an integer with the thousands separator of the page language: a comma, or a point in Dutch. */
export const formatInteger = (value: number): string =>
  value < 0
    ? `-${formatInteger(-value)}`
    : String(Math.trunc(value)).replaceAll(
        /\B(?=(\d{3})+(?!\d))/g,
        getLocale() === "nl" ? "." : ",",
      );

export type ScoreBand = "green" | "orange" | "red";

/** The limits of the score colors as `[minimum score, band]`, highest first. */
export type ScoreBands = ReadonlyArray<readonly [number, ScoreBand]>;

/** The score bands of a report before contract 4.0. */
export const legacyScoreBands: ScoreBands = [
  [70, "green"],
  [40, "orange"],
  [0, "red"],
];

/** The score bands from the inclusive score ranges of a methodology version. */
export const scoreBandsOf = (colours: {
  readonly high: readonly [number, number];
  readonly mid: readonly [number, number];
}): ScoreBands => [
  [colours.high[0], "green"],
  [colours.mid[0], "orange"],
  [0, "red"],
];

/** The score band of a score. The caller gives the limits of the methodology version of its scan. */
export const scoreBand = (score: number, bands: ScoreBands): ScoreBand =>
  bands.find(([minimum]) => score >= minimum)?.[1] ?? "red";

const scoreBandColors: Readonly<Record<ScoreBand, string>> = {
  green: "text-success",
  orange: "text-warning",
  red: "text-error",
};

/** The text color class of a score band. */
export const bandColor = (band: ScoreBand): string => scoreBandColors[band];

/** The text color class of a score. A missing score has no color. */
export const scoreColor = (score: number | null | undefined, bands: ScoreBands): string | null =>
  score === null || score === undefined ? null : scoreBandColors[scoreBand(score, bands)];

/** The color tone and the icon of a category of methodology 2027-01. */
export type HeadlineCategoryStyle = { readonly tone: CategoryTone; readonly icon: string };

/**
 * The color tone and the icon of each category of methodology 2027-01. The tone comes from
 * `headlineCategoryTones`, which the PDF report also reads. Each category has its own icon.
 */
export const headlineCategoryStyles: Readonly<Record<HeadlineCategory, HeadlineCategoryStyle>> = {
  "access-discovery": {
    tone: headlineCategoryTones["access-discovery"],
    icon: "ph-magnifying-glass-duotone",
  },
  "readable-content": {
    tone: headlineCategoryTones["readable-content"],
    icon: "ph-tree-structure-duotone",
  },
  interaction: { tone: headlineCategoryTones.interaction, icon: "ph-cursor-click-duotone" },
  "agent-interfaces": {
    tone: headlineCategoryTones["agent-interfaces"],
    icon: "ph-plugs-connected-duotone",
  },
};

export const isHeadlineCategory = (value: string): value is HeadlineCategory =>
  Object.hasOwn(headlineCategoryStyles, value);

/** The style of a 2027-01 category by its slug (`agent-interfaces`) or its id (`agent_interfaces`). */
const headlineStyle = (category: string): HeadlineCategoryStyle | undefined => {
  const slug = category.replaceAll("_", "-");
  return isHeadlineCategory(slug) ? headlineCategoryStyles[slug] : undefined;
};

/** The color tone of a category: the tone of a 2027-01 category, or the key itself. */
export const categoryTone = (category: string): string => headlineStyle(category)?.tone ?? category;

const categoryIcons: Readonly<Record<string, string>> = {
  discovery: "ph-magnifying-glass-duotone",
  structured_data: "ph-brackets-curly-duotone",
  search: "ph-brackets-curly-duotone",
  semantics: "ph-tree-structure-duotone",
  agent_protocols: "ph-plugs-connected-duotone",
  protocols: "ph-plugs-connected-duotone",
  security: "ph-shield-check-duotone",
  training_exposure: "ph-eye-duotone",
  training: "ph-eye-duotone",
};

/** The Phosphor duotone icon of a scanner category, by category key, short key or 2027-01 slug. */
export const categoryIcon = (category: string): string | undefined =>
  headlineStyle(category)?.icon ?? categoryIcons[category];

const categoryBars: Readonly<Record<string, string>> = {
  discovery: "bg-[var(--color-cat-discovery)]",
  search: "bg-[var(--color-cat-search)]",
  semantics: "bg-[var(--color-cat-semantics)]",
  protocols: "bg-[var(--color-cat-protocols)]",
  security: "bg-[var(--color-cat-security)]",
};

/** The background class of a category progress bar. */
export const categoryBarBg = (category: string): string =>
  categoryBars[categoryTone(category)] ?? "bg-base-content/30";

const categoryLabels: Readonly<Record<string, () => string>> = {
  discovery: m.default_discovery_46bd129b,
  search: m.default_search_ee8672ab,
  semantics: m.default_semantics_b79e34f0,
  protocols: m.default_protocols_93a6dfec,
  security: m.default_security_7ca24215,
};

/** The translated short label of a category slug. */
export const categoryShortLabel = (category: string): string => categoryLabels[category]?.() ?? "-";

export type CardVariant =
  | "default"
  | "coral"
  | "teal"
  | "cyan"
  | "gold"
  | "violet"
  | "muted"
  | "subtle";

const cardThemes: Readonly<Partial<Record<CardVariant, "dark" | "light">>> = {
  violet: "dark",
  coral: "light",
  teal: "light",
  cyan: "light",
  gold: "light",
};

/**
 * The `data-theme` of a card variant, so nested charts read the right color mode.
 * Violet carries light text, so its charts use the dark theme. The other colored cards
 * carry dark text and use the light theme. Default and muted cards follow the page.
 */
export const cardDataTheme = (variant: CardVariant): "dark" | "light" | undefined =>
  cardThemes[variant];

const chartFills: ReadonlySet<CardVariant> = new Set(["coral", "teal", "cyan", "gold"]);

/**
 * The `data-card-fill` of a card variant. No chart color of the palette has 3:1 contrast on
 * each of these bright fills, so the charts in these cards draw in ink (`theme.ts`).
 */
export const cardChartFill = (variant: CardVariant): CardVariant | undefined =>
  chartFills.has(variant) ? variant : undefined;

const cardVariants: Readonly<Record<CardVariant, string>> = {
  default: "bg-base-200 text-base-content",
  coral: "bg-card-coral text-card-coral-content",
  teal: "bg-card-teal text-ink",
  cyan: "bg-card-cyan text-ink",
  gold: "bg-card-gold text-ink",
  violet: "bg-card-violet text-card-violet-content",
  muted: "bg-base-300 text-base-content",
  subtle: "bg-base-content/[0.04] text-base-content",
};

/** The background and text classes of a card variant. */
export const cardVariantClasses = (variant: CardVariant): string => cardVariants[variant];

/** The hover class of a card variant. */
export const cardHoverClass = (variant: CardVariant): string =>
  variant === "muted" || variant === "subtle" ? "card-hover-lift-dark" : "card-hover-lift";

const urlPattern = /(https?:\/\/[^\s<>"]+[^\s<>".),;:])/;

const displayUrl = (url: string): string =>
  url
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/+$/, "");

/** Turns the http and https URLs in a text into links that open in a new tab. */
export const linkify = (text: string): ReactNode =>
  text.split(urlPattern).map((part, index) =>
    index % 2 === 1 ? (
      <a
        key={index}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className="underline hover:opacity-80"
      >
        {displayUrl(part)}
      </a>
    ) : (
      part
    ),
  );

export type CodeLanguage = "html" | "json" | "plain";

/** Detects the highlight language of a code snippet. */
export const detectCodeLanguage = (code: string | null | undefined): CodeLanguage => {
  const trimmed = (code ?? "").trim();
  if (trimmed.startsWith("<")) {
    return "html";
  }
  return trimmed.startsWith("{") || trimmed.startsWith("[") ? "json" : "plain";
};

const leadingPath = /^(?:#|<!--)\s*(\/[\w.-]+(?:\/[\w.-]+)*(?:\.\w+))/;
const embeddedPath = /^(?:#|<!--)\s*.*?(\/[\w.-]+\.(?:txt|xml|json|html|js|css|conf))/;

const firstLineOf = (code: string): string => (code.split("\n", 1)[0] ?? "").trim();

const pathFromComment = (code: string): string | null => {
  const firstLine = firstLineOf(code);
  const match = leadingPath.exec(firstLine) ?? embeddedPath.exec(firstLine);
  return match?.[1]?.replace(/^\/+/, "") ?? null;
};

const htmlMarkers = ["<meta ", "<html ", "<header>", "<main>", "<img ", "<a href="];

const isShellCommand = (code: string): boolean =>
  ["curl ", "sudo "].some((prefix) => firstLineOf(code).startsWith(prefix)) ||
  ["# Verify", "# Install"].some((prefix) => code.startsWith(prefix));

const hasHtml = (code: string): boolean =>
  htmlMarkers.some((marker) => code.includes(marker)) ||
  (code.includes("<h1>") && code.includes("<h2>"));

const titleRules: ReadonlyArray<readonly [(code: string) => boolean, string]> = [
  [(code) => code.includes("application/ld+json"), "JSON-LD"],
  [(code) => code.includes('"openapi"'), "openapi.json"],
  [
    (code) => code.includes('"capabilities"') && code.includes('"skills"'),
    ".well-known/agent.json",
  ],
  [(code) => code.includes('"agents"') && code.startsWith("{"), "agents.json"],
  [(code) => code.includes("toolname"), "HTML"],
  [(code) => code.includes("add_header") || code.includes("Header always set"), "Server config"],
  [isShellCommand, "Terminal"],
  [(code) => code.includes("export async function"), "page.js"],
  [hasHtml, "HTML"],
];

/** Derives a file name or a short title for a code snippet. Returns null when nothing fits. */
export const detectCodeTitle = (code: string | null | undefined): string | null => {
  if (code === null || code === undefined) {
    return null;
  }
  const trimmed = code.trim();
  return pathFromComment(trimmed) ?? titleRules.find(([matches]) => matches(trimmed))?.[1] ?? null;
};
