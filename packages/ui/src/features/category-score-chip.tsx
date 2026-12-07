import { m } from "@isagentready/i18n";
import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { LetterGrade } from "../atoms/letter-grade.tsx";
import { cx } from "../lib/cx.ts";
import {
  type CategoryTone,
  type HeadlineCategory,
  categoryIcon,
  categoryTone,
  headlineCategoryStyles,
  isHeadlineCategory,
  type ScoreBand,
} from "../lib/helpers.tsx";

/** A category of the earlier methodology (its color tone) or a category of methodology 2027-01. */
export type ChipCategory = CategoryTone | HeadlineCategory;
export type HighlightStatus = "pass" | "fail" | "partial" | "skip";

export type CheckpointHighlight = {
  readonly name: string;
  readonly status: HighlightStatus;
  readonly score: number;
  readonly maxScore: number;
};

export type CategoryScoreChipProps = Omit<
  ComponentPropsWithoutRef<"div">,
  "className" | "children"
> & {
  /** The short category label. */
  readonly label: string;
  readonly score: number;
  readonly category: ChipCategory;
  /** The weight of the category in percent. */
  readonly weight?: number | null | undefined;
  readonly grade?: string | null | undefined;
  readonly band?: ScoreBand | undefined;
  /** The full category name of the popout. */
  readonly fullLabel?: string | null | undefined;
  readonly highlights?: ReadonlyArray<CheckpointHighlight> | undefined;
  /** Marks the chip as the active filter. */
  readonly highlighted?: boolean | undefined;
  readonly className?: string | undefined;
};

const dotColors: Readonly<Record<string, string>> = {
  discovery: "bg-[var(--color-cat-discovery)]",
  search: "bg-[var(--color-cat-search)]",
  protocols: "bg-[var(--color-cat-protocols)]",
  semantics: "bg-[var(--color-cat-semantics)]",
  security: "bg-[var(--color-cat-security)]",
};

/** The dot color class of a category. */
export const categoryDotColor = (category: string): string =>
  dotColors[categoryTone(category)] ?? "bg-base-content/40";

/** The color tone of a chip category. */
const toneOf = (category: ChipCategory): CategoryTone =>
  isHeadlineCategory(category) ? headlineCategoryStyles[category].tone : category;

const hoverColors: Readonly<Record<CategoryTone, string>> = {
  discovery: "group-hover/chip:text-[var(--color-cat-discovery)]",
  search: "group-hover/chip:text-[var(--color-cat-search)]",
  semantics: "group-hover/chip:text-[var(--color-cat-semantics)]",
  protocols: "group-hover/chip:text-[var(--color-cat-protocols)]",
  security: "group-hover/chip:text-[var(--color-cat-security)]",
};

const textColors: Readonly<Record<CategoryTone, string>> = {
  discovery: "text-[var(--color-cat-discovery)]",
  search: "text-[var(--color-cat-search)]",
  semantics: "text-[var(--color-cat-semantics)]",
  protocols: "text-[var(--color-cat-protocols)]",
  security: "text-[var(--color-cat-security)]",
};

const highlightStyles: Readonly<
  Record<
    HighlightStatus,
    {
      readonly icon: string;
      readonly background: string;
      readonly text: string;
      readonly row: string;
    }
  >
> = {
  pass: { icon: "ph-check-bold", background: "bg-success/15", text: "text-success", row: "" },
  fail: {
    icon: "ph-x-bold",
    background: "bg-error/15",
    text: "text-error",
    row: "hover:bg-error/[0.04]",
  },
  partial: {
    icon: "ph-minus-bold",
    background: "bg-warning/15",
    text: "text-warning",
    row: "hover:bg-warning/[0.04]",
  },
  skip: {
    icon: "ph-minus",
    background: "bg-base-content/10",
    text: "text-base-content/65",
    row: "",
  },
};

const Progress = ({
  category,
  score,
  small,
}: {
  readonly category: ChipCategory;
  readonly score: number;
  readonly small: boolean;
}): ReactElement =>
  small ? (
    <div className="flex-1 h-1 rounded-full bg-base-content/[0.06] overflow-hidden self-center transition-colors duration-200 group-hover/chip:bg-base-content/[0.10]">
      <div
        className={cx(
          "h-full rounded-full transition-all duration-300",
          categoryDotColor(category),
        )}
        style={{ width: `${score}%` }}
      />
    </div>
  ) : (
    <div className="h-1.5 rounded-full bg-base-content/[0.06] overflow-hidden">
      <div
        className={cx("h-full rounded-full", categoryDotColor(category))}
        style={{ width: `${score}%` }}
      />
    </div>
  );

const HighlightRow = ({
  checkpoint,
}: {
  readonly checkpoint: CheckpointHighlight;
}): ReactElement => {
  const style = highlightStyles[checkpoint.status];
  return (
    <div className={cx("flex items-center gap-2 rounded-md px-1.5 py-1 -mx-1.5", style.row)}>
      <span
        className={cx(
          "shrink-0 flex items-center justify-center size-5 rounded-full",
          style.background,
          style.text,
        )}
      >
        <span className={cx("size-3", style.icon)} />
      </span>
      <span
        className={cx(
          "text-xs leading-tight truncate flex-1 font-medium",
          checkpoint.status === "fail" ? "text-base-content/80" : "text-base-content/65",
        )}
      >
        {checkpoint.name}
      </span>
      <span className={cx("text-xs tabular-nums font-semibold shrink-0", style.text)}>
        {checkpoint.score}/{checkpoint.maxScore}
      </span>
    </div>
  );
};

type PopoutProps = Required<Pick<CategoryScoreChipProps, "category" | "label" | "score">> &
  Pick<CategoryScoreChipProps, "weight" | "grade" | "band" | "fullLabel" | "highlights">;

const Popout = ({
  category,
  label,
  score,
  weight,
  grade,
  band,
  fullLabel,
  highlights = [],
}: PopoutProps): ReactElement => (
  <div
    data-popout-content=""
    aria-hidden="true"
    className={cx(
      "popout-content absolute left-1/2 -translate-x-1/2 z-30 w-60",
      "pointer-events-none",
      "opacity-0 scale-[0.97]",
      "[transition:opacity_150ms_ease,transform_300ms_cubic-bezier(0.34,1.56,0.64,1)]",
      "group-hover/chip:opacity-100 group-hover/chip:scale-100 group-hover/chip:translate-y-0",
    )}
  >
    <div className="relative overflow-hidden rounded-xl bg-base-100 shadow-popout p-3 flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <span
          className={cx(
            "shrink-0 size-7 rounded-lg flex items-center justify-center text-sm",
            textColors[toneOf(category)],
          )}
          style={{ background: `oklch(from var(--color-cat-${toneOf(category)}) l c h / 0.12)` }}
        >
          <span className={categoryIcon(category)} />
        </span>
        <div className="flex flex-col gap-0.5 flex-1 min-w-0">
          <span className="text-xs font-semibold truncate">{fullLabel ?? label}</span>
          {weight !== null && weight !== undefined && (
            <span className="text-xs font-medium text-base-content/65 tabular-nums leading-none">
              {m.default_weight_weight_baafb98f({ weight })}
            </span>
          )}
        </div>
      </div>
      <div className="flex items-end justify-between gap-2">
        <div className="flex items-baseline gap-1.5">
          <span
            className={cx(
              "text-2xl font-extrabold tabular-nums leading-none",
              textColors[toneOf(category)],
            )}
          >
            {score}
          </span>
          <span className="text-xs text-base-content/65 font-medium">/100</span>
        </div>
        {grade !== null && grade !== undefined && (
          <LetterGrade grade={grade} band={band} size="sm" />
        )}
      </div>
      <Progress category={category} score={score} small={false} />
      {highlights.length > 0 && (
        <div className="flex flex-col gap-1.5 pt-2 border-t border-base-content/[0.06]">
          <Eyebrow as="span">{m.default_highlights_4726debe()}</Eyebrow>
          {highlights.map((checkpoint, index) => (
            <HighlightRow key={`${index}-${checkpoint.name}`} checkpoint={checkpoint} />
          ))}
        </div>
      )}
    </div>
    <div className="popout-glow flex justify-center">
      <div
        className="w-8 h-1.5 -mt-px rounded-b-full opacity-40"
        style={{
          background: `linear-gradient(to bottom, var(--color-cat-${toneOf(category)}), transparent)`,
        }}
      />
    </div>
  </div>
);

/** A compact category score with a popout of the details on hover. */
export const CategoryScoreChip = ({
  label,
  score,
  category,
  weight,
  grade,
  band,
  fullLabel,
  highlights,
  highlighted = false,
  className,
  ...rest
}: CategoryScoreChipProps): ReactElement => (
  <div
    className={cx("group/chip relative flex-1 min-w-0", className)}
    style={{ "--glow": `var(--color-cat-${toneOf(category)})` }}
    data-popout-flip=""
    {...rest}
  >
    <div
      className={cx(
        "rounded-lg px-2 py-1.5 flex flex-col gap-1 cursor-default transition-all duration-200 group-hover/chip:bg-base-content/[0.08]",
        highlighted ? "bg-base-content/[0.08]" : "bg-base-content/[0.03]",
      )}
      style={
        highlighted
          ? { boxShadow: `inset 0 0 0 1.5px var(--color-cat-${toneOf(category)})` }
          : undefined
      }
    >
      <div className="flex items-center gap-1.5">
        <span className={cx("size-1.5 rounded-full shrink-0", categoryDotColor(category))} />
        <span
          className={cx(
            "text-xs font-medium truncate leading-none transition-colors duration-200 group-hover/chip:text-base-content/80",
            highlighted ? "text-base-content/80" : "text-base-content/65",
          )}
        >
          {label}
        </span>
      </div>
      <div className="flex items-end gap-1.5">
        <span
          className={cx(
            "text-sm font-bold tabular-nums leading-none transition-colors duration-200",
            hoverColors[toneOf(category)],
          )}
        >
          {score}
        </span>
        <Progress category={category} score={score} small />
      </div>
    </div>
    <Popout
      category={category}
      label={label}
      score={score}
      weight={weight}
      grade={grade}
      band={band}
      fullLabel={fullLabel}
      highlights={highlights}
    />
  </div>
);
