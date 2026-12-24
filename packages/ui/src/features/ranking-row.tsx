import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import { CompanyBadge } from "../atoms/company-badge.tsx";
import { LetterGrade } from "../atoms/letter-grade.tsx";
import { Card } from "../cards/card.tsx";
import { cx } from "../lib/cx.ts";
import { categoryBarBg, categoryShortLabel, type ScoreBand } from "../lib/helpers.tsx";
import { Link } from "../lib/link.tsx";
import {
  CategoryScoreChip,
  type CheckpointHighlight,
  type ChipCategory,
} from "./category-score-chip.tsx";

export type RankingCategory = {
  readonly category: ChipCategory;
  readonly label: string;
  readonly shortLabel?: string | undefined;
  readonly band?: ScoreBand | undefined;
  /**
   * The percentage of the category. `null`: the category does not apply to the site (for example
   * Agent interfaces without an advertised interface). The row keeps an empty slot, so the
   * columns of all rows stay aligned.
   */
  readonly score: number | null;
  readonly weight?: number | null | undefined;
  readonly grade?: string | null | undefined;
  readonly highlights?: ReadonlyArray<CheckpointHighlight> | undefined;
};

export type RankingRowProps = {
  readonly rank: number;
  readonly domain: string;
  readonly score: number;
  readonly grade: string;
  /** The color band of the score in its methodology version. */
  readonly band: ScoreBand;
  readonly categories?: ReadonlyArray<RankingCategory> | undefined;
  /** The category slug of the active filter. */
  readonly highlightCategory?: string | null | undefined;
  readonly size?: "full" | "compact" | undefined;
  readonly headingLevel?: "h2" | "h3" | undefined;
  readonly surface?: "default" | "elevated" | null | undefined;
  readonly className?: string | undefined;
  readonly href: string;
};

/** The value of a category that does not apply: a dash, with the words for assistive technology. */
const NotApplicableValue = ({ className }: { readonly className: string }): ReactElement => (
  <span className={cx("font-bold text-base-content/65", className)}>
    <span aria-hidden="true">–</span>
    <span className="sr-only">{m.default_not_applicable_71bf4fd9()}</span>
  </span>
);

/** The slot of a category that does not apply. It has the size of a `CategoryScoreChip`. */
const NotApplicableChip = ({ label }: { readonly label: string }): ReactElement => (
  <div className="relative flex-1 min-w-0" data-not-applicable="">
    <div className="rounded-lg px-2 py-1.5 flex flex-col gap-1 bg-base-content/[0.015]">
      <div className="flex items-center gap-1.5">
        <span className="size-1.5 rounded-full shrink-0 bg-base-content/20" />
        <span className="text-xs font-medium truncate leading-none text-base-content/65">
          {label}
        </span>
      </div>
      <div className="flex items-end gap-1.5">
        <NotApplicableValue className="text-sm leading-none" />
        <div className="flex-1 h-1 rounded-full bg-base-content/[0.04] self-center" />
      </div>
    </div>
  </div>
);

/** Distinct podium tones for the top three ranks; neutral surface from rank 4. */
const rankBadgeTone = (rank: number): string => {
  switch (rank) {
    case 1:
      return "bg-warning/20 text-warning-strong ring-1 ring-warning/35";
    case 2:
      return "bg-info/15 text-info-strong ring-1 ring-info/30";
    case 3:
      return "bg-primary/15 text-primary ring-1 ring-primary/30";
    default:
      return "bg-base-content/[0.05] text-base-content/65";
  }
};

const Desktop = ({
  rank,
  domain,
  score,
  grade,
  band,
  headingLevel,
  categories,
  highlightCategory,
}: RowParts & Pick<RankingRowProps, "highlightCategory">): ReactElement => {
  const Heading = headingLevel;
  return (
    <div className="hidden lg:flex items-center gap-4">
      <span
        className={cx(
          "shrink-0 flex items-center justify-center size-9 rounded-xl text-sm font-bold tabular-nums",
          rankBadgeTone(rank),
        )}
      >
        {rank}
      </span>
      <div className="shrink-0 flex items-center gap-3 w-56 xl:w-64">
        <CompanyBadge
          url={domain}
          name={domain}
          size="sm"
          className="!rounded-[9px] !ring-0 !border !border-border !bg-base-200"
        />
        <Heading
          className="font-body font-bold text-[15px] leading-[18px] truncate text-base-content"
          title={domain}
        >
          {domain}
        </Heading>
      </div>
      <div className="flex shrink-0 items-baseline gap-[3px] w-16">
        <span className="font-display text-[22px] font-extrabold leading-none tracking-tight tabular-nums text-base-content">
          {score}
        </span>
        <span className="font-mono text-[10px] leading-[12px] text-muted">/100</span>
      </div>
      <div className="shrink-0">
        <LetterGrade
          grade={grade}
          band={band}
          size="sm"
          className="transition-transform duration-200 hover:scale-105"
        />
      </div>
      <div className="flex-1 flex items-center gap-1.5 min-w-0">
        {categories.map((category) =>
          category.score === null ? (
            <NotApplicableChip
              key={category.category}
              label={category.shortLabel ?? categoryShortLabel(category.category)}
            />
          ) : (
            <CategoryScoreChip
              key={category.category}
              label={category.shortLabel ?? categoryShortLabel(category.category)}
              fullLabel={category.label}
              score={category.score}
              category={category.category}
              weight={category.weight}
              grade={category.grade}
              band={category.band}
              highlights={category.highlights}
              highlighted={highlightCategory === category.category}
            />
          ),
        )}
      </div>
    </div>
  );
};

const Compact = ({
  rank,
  domain,
  score,
  grade,
  band,
  headingLevel,
  categories,
  highlightCategory,
  full,
}: RowParts &
  Pick<RankingRowProps, "highlightCategory"> & { readonly full: boolean }): ReactElement => {
  const Heading = headingLevel;
  return (
    <div className={full ? "lg:hidden" : undefined}>
      <div className="flex items-center gap-3">
        <span
          className={cx(
            "shrink-0 flex items-center justify-center size-7 rounded-lg text-xs font-bold tabular-nums",
            rankBadgeTone(rank),
          )}
        >
          {rank}
        </span>
        <CompanyBadge url={domain} name={domain} size="sm" />
        <Heading className="font-display font-bold text-sm uppercase tracking-wide truncate flex-1 min-w-0">
          {domain}
        </Heading>
        <LetterGrade score={score} grade={grade} band={band} size="sm" />
      </div>
      <div
        className={cx(
          "mt-3 grid",
          categories.length === 5 ? "grid-cols-5" : "grid-flow-col auto-cols-fr",
          "gap-2 sm:gap-3",
        )}
      >
        {categories.map((category) => {
          const highlighted = highlightCategory === category.category;
          return (
            <div
              key={category.category}
              className={cx(
                "flex flex-col items-center gap-0.5",
                category.shortLabel !== undefined && "min-w-0",
              )}
            >
              {category.shortLabel !== undefined && (
                <span className="text-center text-xs leading-tight text-base-content/70">
                  {category.shortLabel}
                </span>
              )}
              <div
                className={cx(
                  "mt-auto w-full rounded-full bg-base-content/[0.06] overflow-hidden",
                  highlighted ? "h-1.5" : "h-1",
                )}
              >
                {category.score !== null && (
                  <div
                    className={cx("h-full rounded-full", categoryBarBg(category.category))}
                    style={{ width: `${category.score}%` }}
                  />
                )}
              </div>
              {category.score === null ? (
                <NotApplicableValue className="text-xs leading-none" />
              ) : (
                <span
                  className={cx(
                    "text-xs font-bold tabular-nums leading-none",
                    highlighted ? "text-base-content/80" : "text-base-content/65",
                  )}
                >
                  {category.score}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

type RowParts = Pick<RankingRowProps, "rank" | "domain" | "score" | "grade" | "band"> & {
  readonly headingLevel: "h2" | "h3";
  readonly categories: ReadonlyArray<RankingCategory>;
};

/** A ranked scan result with the score, the grade and the category scores. */
export const RankingRow = ({
  rank,
  domain,
  score,
  grade,
  band,
  categories = [],
  highlightCategory,
  size = "full",
  headingLevel = "h3",
  surface = null,
  className,
  href,
}: RankingRowProps): ReactElement => (
  <Link
    href={href}
    className="group block rounded-[20px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
  >
    <Card
      variant="default"
      surface={surface}
      size="sm"
      className={cx(
        "!rounded-[20px] !overflow-visible border border-border transition-[box-shadow] duration-200 group-hover:ring-1 group-hover:ring-base-content/20",
        className,
      )}
    >
      {size === "full" && (
        <Desktop
          rank={rank}
          domain={domain}
          score={score}
          grade={grade}
          band={band}
          headingLevel={headingLevel}
          categories={categories}
          highlightCategory={highlightCategory}
        />
      )}
      <Compact
        rank={rank}
        domain={domain}
        score={score}
        grade={grade}
        band={band}
        headingLevel={headingLevel}
        categories={categories}
        highlightCategory={highlightCategory}
        full={size === "full"}
      />
    </Card>
  </Link>
);
