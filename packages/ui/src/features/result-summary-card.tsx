import { m } from "@isagentready/i18n";
import type { HTMLAttributes, ReactElement, ReactNode } from "react";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { cx } from "../lib/cx.ts";
import { scoreColor, type ScoreBands } from "../lib/helpers.tsx";
import { StageStrip, type StageCheckpoint } from "./stage-strip.tsx";

export type ResultSummaryCardProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  "className" | "children"
> & {
  readonly score?: number | null | undefined;
  /** The color limits of the methodology version of the score. */
  readonly bands: ScoreBands;
  readonly grade?: string | null | undefined;
  /** The methodology label below the score. */
  readonly methodology?: string | null | undefined;
  readonly passed: number;
  readonly partial: number;
  readonly failed: number;
  readonly skipped?: number | undefined;
  readonly coreScoring?: boolean | undefined;
  readonly auditMode?: boolean | undefined;
  readonly wafContext?: string | null | undefined;
  /** The rows of the stage strip. With them, the strip replaces the four status counts. */
  readonly stages?: ReadonlyArray<StageCheckpoint> | null | undefined;
  readonly className?: string | undefined;
  readonly visualization: ReactNode;
  /** Optional readiness profiles below the facts. */
  readonly profiles?: ReactNode;
};

type Tone = "success" | "warning" | "error" | "neutral";

const toneColors: Readonly<Record<Tone, string>> = {
  success: "text-success",
  warning: "text-warning",
  error: "text-error",
  neutral: "text-base-content/55",
};

const Status = ({
  value,
  label,
  tone,
}: {
  readonly value: number;
  readonly label: string;
  readonly tone: Tone;
}): ReactElement => (
  <div className="flex items-baseline gap-1.5 text-sm">
    <span className={cx("text-score tabular-nums", toneColors[tone])}>{value}</span>
    <span className="text-base-content/65">{label}</span>
  </div>
);

const scoreLabel = (auditMode: boolean, coreScoring: boolean): string => {
  if (auditMode) {
    return m.default_stable_core_score_247303b2();
  }
  return coreScoring
    ? m.default_measured_stable_core_coverage_7f8035c4()
    : m.default_measured_coverage_8f2c012b();
};

const Score = ({
  score,
  bands,
  grade,
  auditMode,
  coreScoring,
}: {
  readonly score: number | null;
  readonly bands: ScoreBands;
  readonly grade: string | null;
  readonly auditMode: boolean;
  readonly coreScoring: boolean;
}): ReactElement => (
  <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
    <div data-result-score="">
      <Eyebrow>{scoreLabel(auditMode, coreScoring)}</Eyebrow>
      <p className={cx("text-score mt-1 text-6xl sm:text-7xl", scoreColor(score, bands))}>
        {score === null ? (
          <span className="text-2xl">
            {coreScoring && !auditMode
              ? m.default_score_unavailable_ec5089d1()
              : m.default_not_assessed_0d1165e7()}
          </span>
        ) : (
          <>
            {score}
            <span className="ml-1 text-xl text-base-content/65">/100</span>
          </>
        )}
      </p>
    </div>
    {(grade !== null || auditMode) && (
      <div data-result-grade="" className="pb-2">
        <Eyebrow>{m.default_methodology_grade_f46726d1()}</Eyebrow>
        <p className={cx("text-score mt-1 text-4xl", scoreColor(score, bands))}>
          {grade ?? m.default_not_assessed_0d1165e7()}
        </p>
      </div>
    )}
  </div>
);

const Counts = ({
  passed,
  partial,
  failed,
  skipped,
  coreScoring,
  stages,
}: Pick<ResultSummaryCardProps, "passed" | "partial" | "failed" | "stages"> & {
  readonly skipped: number;
  readonly coreScoring: boolean;
}): ReactElement => {
  const total = passed + partial + failed;
  return (
    <div className="border-t border-base-content/10 pt-5">
      <p data-checkpoint-total="" className="text-sm font-semibold">
        {coreScoring
          ? m.default_count_core_checkpoint_assessed_09d75199({ count: total })
          : m.default_count_checkpoint_assessed_ab93567c({ count: total })}
      </p>
      {stages !== null && stages !== undefined ? (
        <StageStrip checkpoints={stages} className="mt-3" />
      ) : (
        <div data-checkpoint-statuses="" className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
          <Status value={passed} label={m.default_passed_6928f697()} tone="success" />
          <Status value={partial} label={m.default_partial_6fc229a0()} tone="warning" />
          <Status value={failed} label={m.web_failed_312c054e()} tone="error" />
          <Status value={skipped} label={m.default_skipped_39ee0b09()} tone="neutral" />
        </div>
      )}
    </div>
  );
};

/** The summary of a scan result: the visualization, the score, the grade and the counts. */
export const ResultSummaryCard = ({
  score = null,
  bands,
  grade = null,
  methodology,
  passed,
  partial,
  failed,
  skipped = 0,
  coreScoring = false,
  auditMode = false,
  wafContext,
  stages,
  className,
  visualization,
  profiles,
  ...rest
}: ResultSummaryCardProps): ReactElement => (
  <div
    data-result-overview="visual-first"
    className={cx(
      "rounded-[1.25rem] border border-base-content/10 bg-base-200/65 p-5 sm:p-6 lg:p-8",
      className,
    )}
    {...rest}
  >
    <div className="grid items-center gap-8 lg:grid-cols-[minmax(20rem,1fr)_minmax(0,1fr)] lg:gap-10">
      <div data-result-visualization="" className="flex min-w-0 items-center justify-center">
        {visualization}
      </div>
      <div data-result-facts="" className="space-y-6">
        <div>
          <Score
            score={score}
            bands={bands}
            grade={grade}
            auditMode={auditMode}
            coreScoring={coreScoring}
          />
          {methodology !== null && methodology !== undefined && (
            <p className="mt-2 text-xs text-base-content/60">{methodology}</p>
          )}
        </div>
        <Counts
          passed={passed}
          partial={partial}
          failed={failed}
          skipped={skipped}
          coreScoring={coreScoring}
          stages={stages}
        />
        {profiles !== undefined && profiles !== null && (
          <div data-readiness-profiles="" className="border-t border-base-content/10 pt-5">
            {profiles}
          </div>
        )}
      </div>
    </div>
    {wafContext !== null && wafContext !== undefined && (
      <div className="mt-6 flex items-start gap-3 rounded-xl border border-warning/25 bg-warning/[0.07] p-4">
        <span className="ph-shield-warning-bold mt-0.5 size-5 shrink-0 text-warning" />
        <div>
          <p className="text-sm font-semibold">{m.default_bot_protection_context_1d2ccaa8()}</p>
          <p className="mt-1 text-sm leading-relaxed text-base-content/65">{wafContext}</p>
        </div>
      </div>
    )}
  </div>
);
