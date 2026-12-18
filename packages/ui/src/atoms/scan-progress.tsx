import { m } from "@isagentready/i18n";
import { useEffect, useRef, type ComponentPropsWithoutRef, type ReactElement } from "react";
import { inView } from "../hooks/in-view.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";

export type ScanStep = {
  readonly label: string;
  /** `done`, `active`, `error`, `pending` or `skip`. */
  readonly status: string;
  readonly detail?: string | undefined;
  readonly icon?: string | undefined;
};

type Orientation = "vertical" | "horizontal";

export type ScanProgressProps = Omit<ComponentPropsWithoutRef<"div">, "className" | "children"> & {
  readonly steps: ReadonlyArray<ScanStep>;
  readonly orientation?: Orientation | undefined;
  /** A stable id. It must not change between renders. */
  readonly id: string;
  readonly className?: string | undefined;
};

const stepIcons: Readonly<Record<string, string>> = { done: "ph-check-bold", error: "ph-x-bold" };
const stepTexts: Readonly<Record<string, string>> = {
  done: "text-primary",
  error: "text-error",
  pending: "text-muted",
};

const stepStatusTexts: Readonly<Record<string, () => string>> = {
  done: () => m.default_done_d59943bf(),
  error: () => m.default_failed_312c054e(),
  active: () => m.web_running_c7fff362(),
  pending: () => m.web_waiting_8e5ebf96(),
  skip: () => m.default_skipped_39ee0b09(),
};

/**
 * The translated status of a step for assistive technology. The icon shows the status only to a
 * sighted user. An unknown status gives the status text "Waiting".
 */
export const stepStatusText = (status: string): string =>
  (stepStatusTexts[status] ?? m.web_waiting_8e5ebf96)();

/** The icon classes of a step that is not active, or of an active step with its own icon. A done or
 * failed step shows its status icon, so a completed step differs from a running step by shape. */
const iconClass = (step: ScanStep, active: boolean): string =>
  cx(
    stepIcons[step.status] ?? step.icon ?? "ph-circle",
    "size-4 shrink-0",
    active ? "text-primary" : (stepTexts[step.status] ?? "text-muted"),
  );

const segmentClass = (status: string): string => {
  switch (status) {
    case "done":
      return "bg-primary";
    case "active":
      return "bg-score-high";
    case "error":
      return "bg-error";
    default:
      return "bg-base-300";
  }
};

const labelTone = (status: string): string => {
  switch (status) {
    case "active":
      return "font-semibold text-base-content";
    case "done":
    case "error":
      return "font-medium text-base-content";
    default:
      return "font-medium text-muted";
  }
};

type StepProps = {
  readonly step: ScanStep;
  readonly index: number;
  /** True for the first running step only, so the list has at most one current step. */
  readonly current?: boolean | undefined;
};

const Step = ({ step, index, current }: StepProps): ReactElement => {
  const active = step.status === "active";
  const spinner = active && step.icon === undefined;
  return (
    <div
      role="listitem"
      aria-current={current === true ? "step" : undefined}
      className="flex min-w-0 flex-1 flex-col gap-2"
      style={{ animationDelay: `${index * 80}ms` }}
      data-animate=""
    >
      <div
        className={cx(
          "h-5 w-full rounded-[4px] transition-colors duration-300 motion-reduce:transition-none",
          segmentClass(step.status),
        )}
        aria-hidden="true"
      />
      <div className="flex min-w-0 items-start gap-1.5">
        {spinner ? (
          <span
            className="ph-spinner-gap-bold size-4 shrink-0 text-primary animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : (
          <span className={iconClass(step, active)} aria-hidden="true" />
        )}
        <div className="min-w-0">
          <span className={cx("block text-[13px] leading-[18px]", labelTone(step.status))}>
            {step.label}
            <span className="sr-only">{`, ${stepStatusText(step.status)}`}</span>
          </span>
          {step.detail !== undefined && (
            <span className="mt-0.5 block text-xs leading-[17px] text-muted">{step.detail}</span>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * The blocky segmented step bar of the scan progress. One segment per scan step: done, running,
 * failed or waiting. It never shows a percentage. The wrapper keeps progressbar semantics and
 * the steps stay a list for assistive technology.
 */
export const ScanProgress = ({
  steps,
  orientation = "vertical",
  id,
  className,
  ...rest
}: ScanProgressProps): ReactElement => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => mountOn(ref, inView), [steps]);
  const currentIndex = steps.findIndex((step) => step.status === "active");
  const completed = steps.filter((step) => step.status === "done").length;
  return (
    <div
      ref={ref}
      id={id}
      className={cx(
        "flex w-full flex-col gap-2",
        orientation === "horizontal" && "px-1 py-2",
        className,
      )}
      role="progressbar"
      aria-label={m.web_scan_progress_eee3a299()}
      aria-valuemin={0}
      aria-valuemax={Math.max(steps.length, 1)}
      aria-valuenow={completed > 0 ? completed : undefined}
      data-orientation={orientation}
      {...rest}
    >
      <div className="flex w-full items-start gap-1.5" role="list">
        {steps.map((step, index) => (
          <Step
            key={`${index}-${step.label}`}
            step={step}
            index={index}
            current={index === currentIndex}
          />
        ))}
      </div>
    </div>
  );
};
