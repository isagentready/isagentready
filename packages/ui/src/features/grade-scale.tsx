import type { CSSProperties, HTMLAttributes, ReactElement } from "react";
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
  readonly className?: string | undefined;
};

/** The lower grade of a color band has a lighter tone, so each grade is visible on the scale. */
const gradeFills: Readonly<Record<string, string>> = {
  B: "bg-score-high/60",
  D: "bg-score-low/60",
};

const bandFills: Readonly<Record<ScoreBand, string>> = {
  green: "bg-score-high",
  orange: "bg-score-mid",
  red: "bg-score-low",
};

type Segment = GradeScaleBand & { readonly end: number; readonly active: boolean };

const segmentsOf = (
  bands: ReadonlyArray<GradeScaleBand>,
  score: number | null,
): ReadonlyArray<Segment> => {
  const sorted = bands.toSorted((left, right) => left.min - right.min);
  return sorted.map((band, index) => {
    const next = sorted[index + 1]?.min;
    const below = next === undefined || (score ?? 0) < next;
    return {
      ...band,
      end: next ?? 100,
      active: score !== null && score >= band.min && below,
    };
  });
};

/** The position of a number below the scale. The first and the last number stay inside it. */
const tickStyle = (value: number): CSSProperties => {
  if (value === 0) return { left: "0%" };
  return value === 100 ? { right: "0%" } : { left: `calc(${value}% - 7px)` };
};

/** The grade bands of a methodology as one bar from 0 to 100, with the score marked. */
export const GradeScale = ({
  bands,
  score,
  label,
  className,
  ...rest
}: GradeScaleProps): ReactElement => {
  const segments = segmentsOf(bands, score);
  const marked = score === null ? null : Math.min(Math.max(score, 0), 100);
  return (
    <div data-grade-scale="" className={className} {...rest}>
      <p className="sr-only">{label}</p>
      <div className="relative w-full pt-[30px]" aria-hidden="true">
        <div className="flex w-full items-end gap-1">
          {segments.map((segment) => (
            <div
              key={segment.grade}
              className="flex min-w-0 basis-0 flex-col justify-end gap-[7px]"
              style={{ flexGrow: segment.end - segment.min }}
            >
              <div
                data-grade-band={segment.grade}
                className={cx(
                  "w-full shrink-0 rounded-[3px]",
                  segment.active ? "h-3" : "h-2",
                  gradeFills[segment.grade] ?? bandFills[segment.band],
                )}
              />
              <span
                className={cx(
                  "text-center font-display text-xs leading-[14px]",
                  segment.active ? "font-extrabold text-base-content" : "font-bold text-muted",
                )}
              >
                {segment.grade}
              </span>
            </div>
          ))}
        </div>
        <div className="relative mt-[7px] h-[11px] w-full">
          {[...segments.map((segment) => segment.min), 100].map((value) => (
            <span
              key={value}
              className="absolute top-0 font-mono text-[10px] leading-3 text-muted"
              style={tickStyle(value)}
            >
              {value}
            </span>
          ))}
        </div>
        {marked !== null && (
          <div
            data-grade-marker=""
            className="absolute -top-0.5 flex w-9 flex-col items-center"
            style={{ left: `clamp(0%, calc(${marked}% - 18px), calc(100% - 36px))` }}
          >
            <span className="rounded-[6px] bg-ink px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-[14px] text-ink-content dark:bg-base-content dark:text-base-200">
              {Math.round(marked)}
            </span>
            <span className="h-[26px] w-0.5 shrink-0 rounded-[2px] bg-base-content" />
          </div>
        )}
      </div>
    </div>
  );
};
