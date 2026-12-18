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

const circles = {
  done: "border-2 border-primary bg-primary text-primary-content",
  current: "border-2 border-ink bg-ink text-ink-content shadow-[0_0_0_4px_rgba(12,123,107,0.12)]",
  next: "border border-[var(--field-border)] bg-base-200 text-muted",
} as const;

const labels = {
  done: "text-base-content",
  current: "text-base-content",
  next: "text-muted",
} as const;

const connectors = {
  done: "bg-primary",
  current: "bg-base-content/10",
  next: "bg-base-content/10",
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
  <nav id={id} aria-label={copy.progressLabel} className="min-w-0">
    <div className="flex items-center gap-3 sm:hidden">
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-ink font-mono text-sm font-bold text-ink-content"
      >
        {currentStep}
      </span>
      <div className="min-w-0">
        <p
          id={currentStep === 4 ? "alert-schedule-mobile-step" : undefined}
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-muted"
        >
          {copy.mobileStep}
        </p>
        <p className="break-words text-sm font-bold text-base-content">
          {copy.steps[currentStep - 1]}
        </p>
      </div>
    </div>
    <ol className="sr-only sm:not-sr-only sm:flex sm:items-center sm:gap-2 sm:rounded-box sm:border sm:border-border sm:bg-base-200 sm:px-4 sm:py-5">
      {copy.steps.map((step, offset) => {
        const index = offset + 1;
        const state = stepState(index, currentStep);
        const last = offset === copy.steps.length - 1;
        return (
          <li
            key={step}
            aria-current={state === "current" ? "step" : undefined}
            className="flex min-w-0 flex-1 items-center gap-2.5"
          >
            <span
              aria-hidden="true"
              className={cx(
                "flex size-[30px] shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold leading-[14px]",
                circles[state],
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
                "min-w-0 text-xs leading-tight lg:text-sm",
                state === "next" ? "font-medium" : "font-bold",
                labels[state],
              )}
            >
              {step}
            </span>
            {!last && (
              <span
                aria-hidden="true"
                className={cx("h-[2px] min-w-2 grow rounded-[2px]", connectors[state])}
              />
            )}
          </li>
        );
      })}
    </ol>
  </nav>
);
