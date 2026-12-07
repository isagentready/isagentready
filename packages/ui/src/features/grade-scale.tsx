import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import type { ScoreBand } from "../lib/helpers.tsx";

export type GradeScaleBand = {
  readonly grade: string;
  /** The lowest score of the grade. */
  readonly min: number;
  readonly band: ScoreBand;
};

export type GradeScaleProps = Omit<HTMLAttributes<HTMLDivElement>, "className" | "children"> & {
  /** The grade bands of the methodology, in any order. */
  readonly bands: ReadonlyArray<GradeScaleBand>;
  /** The score to mark, or `null` for a scan without a score. */
  readonly score: number | null;
  /** The text alternative of the scale, for example "Grade bands: A from 90, B from 75". */
  readonly label: string;
  /** Shows only the label of the band of the score. */
  readonly compact?: boolean | undefined;
  readonly className?: string | undefined;
};

const activeBandBackgrounds: Readonly<Record<ScoreBand, string>> = {
  green: "bg-success",
  orange: "bg-warning",
  red: "bg-error",
};

/** Inactive segments keep at least 3:1 graphical contrast in both light and dark themes. */
const inactiveBandBackgrounds: Readonly<Record<ScoreBand, string>> = {
  green: "bg-success/65",
  orange: "bg-warning/65",
  red: "bg-error/65",
};

type Segment = GradeScaleBand & { readonly max: number; readonly active: boolean };

const segmentsOf = (
  bands: ReadonlyArray<GradeScaleBand>,
  score: number | null,
): ReadonlyArray<Segment> => {
  const sorted = [...bands].sort((left, right) => left.min - right.min);
  return sorted.map((band, index) => {
    const max = (sorted[index + 1]?.min ?? 101) - 1;
    return { ...band, max, active: score !== null && score >= band.min && score <= max };
  });
};

/** The width of a band: its share of the 101 scores from 0 to 100. */
const widthOf = (segment: Segment): number => ((segment.max - segment.min + 1) * 100) / 101;

/** The grade bands of a methodology as one bar from 0 to 100, with the score marked. */
export const GradeScale = ({
  bands,
  score,
  label,
  compact = false,
  className,
  ...rest
}: GradeScaleProps): ReactElement => {
  const segments = segmentsOf(bands, score);
  return (
    <div data-grade-scale="" className={className} {...rest}>
      <p className="sr-only">{label}</p>
      <div className="relative flex h-3 items-center gap-0.5" aria-hidden="true">
        {segments.map((segment) => (
          <div
            key={segment.grade}
            data-grade-band={segment.grade}
            className={cx(
              "first:rounded-l-full last:rounded-r-full",
              segment.active
                ? cx("h-2.5 rounded-sm", activeBandBackgrounds[segment.band])
                : cx("h-1.5", inactiveBandBackgrounds[segment.band]),
            )}
            style={{ width: `${widthOf(segment)}%` }}
          />
        ))}
        {score !== null && (
          <span
            data-grade-marker=""
            className="absolute -top-0.5 h-4 w-1 -translate-x-1/2 rounded-full bg-base-content ring-2 ring-base-200"
            style={{ left: `${((Math.min(Math.max(score, 0), 100) + 0.5) * 100) / 101}%` }}
          />
        )}
      </div>
      <div className="mt-1.5 flex text-xs text-base-content/75 tabular-nums" aria-hidden="true">
        {segments.map((segment) => (
          <span
            key={segment.grade}
            className={cx(
              "whitespace-nowrap last:text-right",
              segment.active && "font-bold text-base-content",
              compact && !segment.active && "invisible",
            )}
            style={{ width: `${widthOf(segment)}%` }}
          >
            {segment.min > 0 ? `${segment.grade} ${segment.min}+` : segment.grade}
          </span>
        ))}
      </div>
    </div>
  );
};
