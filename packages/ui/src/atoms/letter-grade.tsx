import { useEffect, useId, useRef, type ComponentPropsWithoutRef, type ReactElement } from "react";
import { countUp } from "../hooks/count-up.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";
import { scoreBand, scoreColor, type ScoreBand } from "../lib/helpers.tsx";

type Size = "sm" | "md" | "lg" | "xl";

type CommonProps = {
  readonly size?: Size | undefined;
  readonly className?: string | undefined;
};

type ScoreOnlyProps = CommonProps &
  Omit<ComponentPropsWithoutRef<"span">, "className" | "children"> & {
    readonly grade?: undefined;
    readonly score: number;
    /** A suffix such as `/100`. */
    readonly suffix?: string | undefined;
    /** The start value of the count-up animation. Without it, the score does not animate. */
    readonly animateFrom?: number | undefined;
    /** The duration of the count-up animation in milliseconds. */
    readonly duration?: number | undefined;
  };

type GradeProps = CommonProps &
  Omit<ComponentPropsWithoutRef<"div">, "className" | "children"> & {
    readonly grade: string;
    readonly band?: ScoreBand | undefined;
    readonly score?: number | undefined;
    /** The layout when the grade and the score show together. */
    readonly orientation?: "vertical" | "horizontal" | undefined;
  };

export type LetterGradeProps = ScoreOnlyProps | GradeProps;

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
  sm: "rounded-full px-2.5 py-0.5 gap-1.5",
  md: "rounded-full px-3 py-1 gap-2",
  lg: "rounded-full px-3.5 py-1.5 gap-2.5",
  xl: "rounded-full px-4 py-2 gap-3",
};
const horizontalTexts: Readonly<Record<Size, string>> = {
  sm: "text-xs",
  md: "text-sm",
  lg: "text-base",
  xl: "text-lg",
};

const dividers: Readonly<Record<ScoreBand, string>> = {
  green: "bg-success/15",
  orange: "bg-warning/15",
  red: "bg-error/15",
};
const texts: Readonly<Record<ScoreBand, string>> = {
  green: "text-success",
  orange: "text-warning",
  red: "text-error",
};
const backgrounds: Readonly<Record<ScoreBand, string>> = {
  green: "bg-success/10 ring-1 ring-success/20",
  orange: "bg-warning/10 ring-1 ring-warning/20",
  red: "bg-error/10 ring-1 ring-error/20",
};
const glows: Readonly<Record<ScoreBand, string>> = {
  green: "score-glow-green",
  orange: "score-glow-orange",
  red: "score-glow-red",
};

/** The color band from the score. Without a score, the grade selects the band. */
const colorBand = (score: number | undefined, grade: string): ScoreBand => {
  if (score !== undefined) {
    return scoreBand(score);
  }
  if (["A+", "A", "B", "B+"].includes(grade)) {
    return "green";
  }
  return ["C", "C+", "D", "D+"].includes(grade) ? "orange" : "red";
};

const Suffix = ({ suffix }: { readonly suffix: string | undefined }): ReactElement | null =>
  suffix === undefined ? null : (
    <span className="text-[length:max(0.4em,0.75rem)] font-medium text-current/65">{suffix}</span>
  );

const AnimatedScore = ({
  score,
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
        scoreColor(score),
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
        scoreColor(score),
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
  band: selectedBand,
  score = 0,
  orientation = "vertical",
  size = "md",
  className,
  ...rest
}: GradeProps): ReactElement => {
  const band = selectedBand ?? colorBand(score, grade);
  if (orientation === "horizontal") {
    return (
      <div
        className={cx(
          "inline-flex items-center justify-center shrink-0",
          horizontalContainers[size],
          backgrounds[band],
          className,
        )}
        {...rest}
      >
        <span
          className={cx(
            "text-score font-semibold leading-none",
            horizontalTexts[size],
            texts[band],
          )}
        >
          {grade}
        </span>
        <span className={cx("w-px self-stretch", dividers[band])} />
        <span
          className={cx(
            "text-score font-bold tabular-nums leading-none",
            horizontalTexts[size],
            texts[band],
          )}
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
          "text-score font-semibold uppercase tracking-widest leading-none",
          verticalGrades[size],
          texts[band],
          glows[band],
        )}
      >
        {grade}
      </span>
      {(size === "lg" || size === "xl") && <span className={cx("w-3/4 h-px", dividers[band])} />}
      <span
        className={cx(
          "text-score font-bold tabular-nums leading-none",
          verticalNumbers[size],
          texts[band],
        )}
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
  orientation: _orientation,
  ...rest
}: GradeProps): ReactElement => {
  const band = selectedBand ?? colorBand(undefined, grade);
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
      <span className={cx("text-score font-bold", gradeTexts[size], texts[band], glows[band])}>
        {grade}
      </span>
    </span>
  );
};

/**
 * The score display. It shows the grade only, the score only, or both. The score sets the color
 * band. Without a score, the grade sets it.
 */
export const LetterGrade = (props: LetterGradeProps): ReactElement => {
  if (props.grade === undefined) {
    return <ScoreOnly {...props} />;
  }
  return props.score === undefined ? <GradeOnly {...props} /> : <GradeAndScore {...props} />;
};
