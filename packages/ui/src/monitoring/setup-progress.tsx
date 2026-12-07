import type { ReactElement } from "react";
import { Icon } from "../core/icon.tsx";
import { cx } from "../lib/cx.ts";

export type SetupProgressCopy = {
  readonly progressLabel: string;
  readonly mobileStep: string;
  readonly steps: ReadonlyArray<string>;
};

const stepState = (index: number, current: number): "done" | "current" | "next" => {
  if (index < current) {
    return "done";
  }
  return index === current ? "current" : "next";
};

const bars = { done: "bg-success", current: "bg-primary", next: "bg-base-content/10" } as const;
const badges = {
  done: "bg-success/15 text-success",
  current: "bg-primary text-primary-content",
  next: "bg-base-200 text-base-content/70",
} as const;

/** The five steps of the monitoring setup. */
export const SetupProgress = ({
  id,
  copy,
  currentStep,
}: {
  readonly id: string;
  readonly copy: SetupProgressCopy;
  readonly currentStep: number;
}): ReactElement => (
  <nav id={id} aria-label={copy.progressLabel}>
    <div className="flex items-center gap-3 sm:hidden">
      <span
        aria-hidden="true"
        className="grid size-9 place-items-center rounded-full bg-primary font-bold text-primary-content"
      >
        {currentStep}
      </span>
      <div>
        <p
          id={currentStep === 4 ? "alert-schedule-mobile-step" : undefined}
          className="text-xs font-semibold uppercase tracking-[0.14em] text-base-content/70"
        >
          {copy.mobileStep}
        </p>
        <p className="font-semibold">{copy.steps[currentStep - 1]}</p>
      </div>
    </div>
    <ol className="sr-only grid-cols-5 gap-2 sm:not-sr-only sm:grid">
      {copy.steps.map((step, offset) => {
        const index = offset + 1;
        const state = stepState(index, currentStep);
        return (
          <li
            key={step}
            aria-current={state === "current" ? "step" : undefined}
            className="min-w-0"
          >
            <div aria-hidden="true" className={cx("h-1.5 rounded-full", bars[state])} />
            <div className="mt-2 flex items-start gap-2">
              <span
                aria-hidden="true"
                className={cx(
                  "grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold",
                  badges[state],
                )}
              >
                {state === "done" ? (
                  <Icon name="ph-check" className="size-3.5" />
                ) : (
                  <span>{index}</span>
                )}
              </span>
              <span
                className={cx(
                  "pt-0.5 text-xs font-semibold leading-tight",
                  state === "current" ? "text-base-content" : "text-base-content/65",
                )}
              >
                {step}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  </nav>
);
