import { useEffect, useId, useRef, type ComponentPropsWithoutRef, type ReactElement } from "react";
import { countUp } from "../hooks/count-up.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";
import { scoreBand, type ScoreBand, type ScoreBands } from "../lib/helpers.tsx";

type Size = "sm" | "md" | "lg" | "xl";

type CommonProps = {
  readonly size?: Size | undefined;
  readonly className?: string | undefined;
};

type ScoreOnlyProps = CommonProps &
  Omit<ComponentPropsWithoutRef<"span">, "className" | "children"> & {
    readonly grade?: undefined;
    readonly score: number;
    /** The color limits of the methodology version of the score. */
    readonly bands: ScoreBands;
    /** A suffix such as `/100`. */
    readonly suffix?: string | undefined;
    /** The start value of the count-up animation. Without it, the score does not animate. */
    readonly animateFrom?: number | undefined;
    /** The duration of the count-up animation in milliseconds. */
    readonly duration?: number | undefined;
  };

type GradeOnlyProps = CommonProps &
  Omit<ComponentPropsWithoutRef<"div">, "className" | "children"> & {
    readonly grade: string;
    /** The color band of the grade. Without it, the letter selects the band. */
    readonly band?: ScoreBand | undefined;
    readonly score?: undefined;
  };

type GradeAndScoreProps = CommonProps &
  Omit<ComponentPropsWithoutRef<"div">, "className" | "children"> & {
    readonly grade: string;
    readonly score: number;
    /** The color band of the score in its methodology version. */
    readonly band: ScoreBand;
    /** The layout of the grade and the score. */
    readonly orientation?: "vertical" | "horizontal" | undefined;
  };

export type LetterGradeProps = ScoreOnlyProps | GradeOnlyProps | GradeAndScoreProps;

const scoreSizes: Readonly<Record<Size, string>> = {
  sm: "text-2xl",
  md: "text-4xl",
  lg: "text-5xl",
  xl: "text-6xl",
};
const gradeContainers: Readonly<Record<Size, string>> = {
  sm: "size-10",
  md: "size-14",
  lg: "size-20",
  xl: "size-24",
};
const gradeTexts: Readonly<Record<Size, string>> = {
  sm: "text-lg",
  md: "text-2xl",
  lg: "text-4xl",
  xl: "text-5xl",
};
const verticalContainers: Readonly<Record<Size, string>> = {
  sm: "rounded-xl w-12 px-2 py-1.5 gap-0",
  md: "rounded-2xl w-16 px-3 py-2.5 gap-0.5",
  lg: "rounded-2xl w-20 px-4 py-3 gap-1",
  xl: "rounded-3xl w-24 px-5 py-4 gap-1",
};
const verticalGrades: Readonly<Record<Size, string>> = {
  sm: "text-xs",
  md: "text-xs",
  lg: "text-xs",
  xl: "text-sm",
};
const verticalNumbers: Readonly<Record<Size, string>> = {
  sm: "text-lg",
  md: "text-2xl",
  lg: "text-3xl",
  xl: "text-4xl",
};
const horizontalContainers: Readonly<Record<Size, string>> = {
  sm: "gap-1.5 pl-1 pr-2.5 py-0.5",
  md: "gap-2 pl-1 pr-3 py-1",
  lg: "gap-2.5 pl-1 pr-3.5 py-1.5",
  xl: "gap-3 pl-1 pr-4 py-2",
};
const horizontalTexts: Readonly<Record<Size, string>> = {
  sm: "text-xs",
  md: "text-sm",
  lg: "text-base",
  xl: "text-lg",
};
const gradeCircleSizes: Readonly<Record<Size, string>> = {
  sm: "size-5 text-[10px]",
  md: "size-7 text-xs",
  lg: "size-8 text-sm",
  xl: "size-10 text-base",
};

// Warm editorial grade tokens: teal for A/B, amber for C and coral for D/F.
const backgrounds: Readonly<Record<ScoreBand, string>> = {
  green: "border border-score-high/50 bg-score-high-tint",
  orange: "border border-score-mid/55 bg-score-mid-tint",
  red: "border border-score-low/50 bg-score-low-tint",
};
const texts: Readonly<Record<ScoreBand, string>> = {
  green: "text-success !text-score-high-text",
  orange: "text-warning !text-score-mid-text",
  red: "text-error !text-score-low-text",
};
const dividers: Readonly<Record<ScoreBand, string>> = {
  green: "bg-score-high/50",
  orange: "bg-score-mid/55",
  red: "bg-score-low/50",
};

/** The color band of a grade letter. */
const gradeBand = (grade: string): ScoreBand => {
  if (["A+", "A", "B", "B+"].includes(grade)) {
    return "green";
  }
  return ["C", "C+", "D", "D+"].includes(grade) ? "orange" : "red";
};

const Suffix = ({ suffix }: { readonly suffix: string | undefined }): ReactElement | null =>
  suffix === undefined ? null : (
    <span className="text-[length:max(0.4em,0.75rem)] font-bold text-current/65">{suffix}</span>
  );

const AnimatedScore = ({
  score,
  bands,
  size = "md",
  suffix,
  animateFrom = 0,
  duration = 800,
  className,
  ...rest
}: ScoreOnlyProps): ReactElement => {
  const ref = useRef<HTMLSpanElement>(null);
  const id = `score-${useId()}`;
  useEffect(() => mountOn(ref, countUp), [score, animateFrom, duration]);
  return (
    <span
      {...rest}
      ref={ref}
      // The behaviour needs a stable id. Like the Phoenix hook id, it wins over an `id` prop.
      id={id}
      className={cx(
        "text-score inline-flex items-baseline gap-1",
        "animate-stat-value",
        scoreSizes[size],
        texts[scoreBand(score, bands)],
        className,
      )}
      data-from={animateFrom}
      data-to={score}
      data-duration={duration}
    >
      <span data-count-value="">{animateFrom}</span>
      <Suffix suffix={suffix} />
    </span>
  );
};

const ScoreOnly = (props: ScoreOnlyProps): ReactElement => {
  if (props.animateFrom !== undefined) {
    return <AnimatedScore {...props} />;
  }
  const {
    score,
    bands,
    size = "md",
    suffix,
    animateFrom: _animateFrom,
    duration: _duration,
    className,
    ...rest
  } = props;
  return (
    <span
      className={cx(
        "text-score inline-flex items-baseline gap-1",
        scoreSizes[size],
        texts[scoreBand(score, bands)],
        className,
      )}
      {...rest}
    >
      <span>{score}</span>
      <Suffix suffix={suffix} />
    </span>
  );
};

const GradeAndScore = ({
  grade,
  band,
  score,
  orientation = "vertical",
  size = "md",
  className,
  ...rest
}: GradeAndScoreProps): ReactElement => {
  if (orientation === "horizontal") {
    return (
      <div
        className={cx(
          "inline-flex items-center justify-center shrink-0 rounded-full border border-border bg-base-100",
          horizontalContainers[size],
          className,
        )}
        {...rest}
      >
        <span
          className={cx(
            "text-score inline-flex items-center justify-center shrink-0 rounded-full leading-none",
            gradeCircleSizes[size],
            backgrounds[band],
            texts[band],
          )}
        >
          {grade}
        </span>
        <span
          className={cx("text-score tabular-nums leading-none", horizontalTexts[size], texts[band])}
        >
          {score}
        </span>
      </div>
    );
  }
  return (
    <div
      className={cx(
        "flex flex-col items-center justify-center shrink-0",
        verticalContainers[size],
        backgrounds[band],
        className,
      )}
      {...rest}
    >
      <span
        className={cx(
          "text-score uppercase tracking-widest leading-none",
          verticalGrades[size],
          texts[band],
        )}
      >
        {grade}
      </span>
      {(size === "lg" || size === "xl") && <span className={cx("w-3/4 h-px", dividers[band])} />}
      <span
        className={cx("text-score tabular-nums leading-none", verticalNumbers[size], texts[band])}
      >
        {score}
      </span>
    </div>
  );
};

const GradeOnly = ({
  grade,
  size = "md",
  className,
  band: selectedBand,
  score: _score,
  ...rest
}: GradeOnlyProps): ReactElement => {
  const band = selectedBand ?? gradeBand(grade);
  return (
    <span
      className={cx(
        "inline-flex items-center justify-center rounded-full",
        gradeContainers[size],
        backgrounds[band],
        className,
      )}
      {...rest}
    >
      <span className={cx("text-score", gradeTexts[size], texts[band])}>{grade}</span>
    </span>
  );
};

/**
 * The score display. It shows the grade only, the score only, or both. The caller gives the color
 * band or the color limits of a score. A grade without a score and a band sets its own color.
 */
export const LetterGrade = (props: LetterGradeProps): ReactElement => {
  if (props.grade === undefined) {
    return <ScoreOnly {...props} />;
  }
  return props.score === undefined ? <GradeOnly {...props} /> : <GradeAndScore {...props} />;
};
