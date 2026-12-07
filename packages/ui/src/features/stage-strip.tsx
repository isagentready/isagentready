import { m } from "@isagentready/i18n";
import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { stageName } from "./checkpoint-chips.tsx";

export type StageCheckpoint = {
  readonly stage?: string | null | undefined;
  readonly status?: string | null | undefined;
};

type Tone = "neutral" | "success" | "warning" | "error";

export type StageCount = {
  readonly stage: string;
  readonly passed: number;
  readonly total: number;
  readonly tone: Tone;
};

const stages = ["find", "read", "act"] as const;

/** The tone of a stage from its passed and assessed counts. Matches the 75% green threshold of 2027-01. */
export const stageTone = (passed: number, total: number): Tone => {
  if (total === 0) {
    return "neutral";
  }
  if (passed * 4 >= total * 3) {
    return "success";
  }
  return passed * 2 >= total ? "warning" : "error";
};

/** The passed and assessed checkpoints of each stage. Skipped and informational rows do not count. */
export const stageCounts = (
  checkpoints: ReadonlyArray<StageCheckpoint>,
): ReadonlyArray<StageCount> => {
  const assessed = checkpoints.filter((checkpoint) =>
    ["pass", "partial", "fail"].includes(String(checkpoint.status ?? "")),
  );
  return stages.map((stage) => {
    const rows = assessed.filter((checkpoint) => checkpoint.stage === stage);
    const passed = rows.filter((checkpoint) => checkpoint.status === "pass").length;
    return { stage, passed, total: rows.length, tone: stageTone(passed, rows.length) };
  });
};

const toneColors: Readonly<Record<Tone, string>> = {
  success: "text-success",
  warning: "text-warning",
  error: "text-error",
  neutral: "text-base-content/65",
};

export type StageStripProps = Omit<HTMLAttributes<HTMLElement>, "className" | "children"> & {
  readonly checkpoints: ReadonlyArray<StageCheckpoint>;
  /** Counts that a caller already grouped. They replace the counts of `checkpoints`. */
  readonly counts?: ReadonlyArray<StageCount> | undefined;
  /** The accessible name of the summary. */
  readonly label?: string | undefined;
  /** `cells`: three cells. `inline`: one line of phrasing content, without a stage that has no assessed checkpoints. */
  readonly variant?: "cells" | "inline" | undefined;
  readonly className?: string | undefined;
};

/** The Find, Read and Act pass counts. */
export const StageStrip = ({
  checkpoints,
  counts: given,
  label,
  variant = "cells",
  className,
  ...rest
}: StageStripProps): ReactElement => {
  const counts = given ?? stageCounts(checkpoints);
  if (variant === "inline") {
    return (
      <span
        data-stage-summary=""
        className={cx("flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm", className)}
        {...rest}
      >
        {counts
          .filter((count) => count.total > 0)
          .map((count) => (
            <span key={count.stage} data-stage={count.stage} data-tone={count.tone}>
              <span className="text-base-content/65">{stageName(count.stage)}</span>{" "}
              <span className={cx("font-bold tabular-nums", toneColors[count.tone])}>
                {`${count.passed}/${count.total}`}
              </span>
            </span>
          ))}
      </span>
    );
  }
  return (
    <dl
      data-stage-summary=""
      aria-label={label ?? m.default_results_per_stage_3267fa2e()}
      className={cx("grid grid-cols-3 gap-2", className)}
      {...rest}
    >
      {counts.map((count) => (
        <div
          key={count.stage}
          data-stage={count.stage}
          data-tone={count.tone}
          className="min-w-0 rounded-lg bg-base-content/[0.03] px-3 py-2"
        >
          <dt className="truncate text-xs text-base-content/65">{stageName(count.stage)}</dt>
          <dd className={cx("text-score text-lg font-bold tabular-nums", toneColors[count.tone])}>
            {`${count.passed}/${count.total}`}
            <span className="sr-only">{m.default_passed_f45a6f77()}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
};
