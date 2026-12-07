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
const stepBackgrounds: Readonly<Record<string, string>> = {
  done: "bg-success/15",
  active: "bg-primary/15",
  error: "bg-error/15",
};
const stepTexts: Readonly<Record<string, string>> = {
  done: "text-success",
  error: "text-error",
  pending: "text-base-content/30",
};

const lineColor = (status: string, position: "before" | "after"): string => {
  if (status === "done" || ((status === "active" || status === "error") && position === "before")) {
    return "bg-success/40";
  }
  return "bg-base-300";
};

type StepProps = {
  readonly step: ScanStep;
  readonly index: number;
  readonly total: number;
  readonly orientation: Orientation;
};

/** The icon classes of a step that is not active, or of an active step with its own icon. */
const iconClass = (step: ScanStep, active: boolean): string =>
  cx(
    step.icon ?? stepIcons[step.status] ?? "ph-circle",
    "size-4",
    active ? "text-primary" : (stepTexts[step.status] ?? "text-base-content/40"),
  );

const StepIcon = ({ step }: { readonly step: ScanStep }): ReactElement => {
  const active = step.status === "active";
  const spinner = active && step.icon === undefined;
  return (
    <div
      className={cx(
        "shrink-0 flex items-center justify-center size-8 rounded-full",
        "transition-all duration-300",
        stepBackgrounds[step.status] ?? "bg-base-content/10",
        active && "ring-2 ring-primary/15 text-primary animate-traffic-pulse",
      )}
    >
      {!spinner && <span className={iconClass(step, active)} />}
      {spinner && (
        <span
          className="ph-spinner-gap-bold size-4 text-primary animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      )}
    </div>
  );
};

/** The step icon with the lines to the previous and the next step. */
const StepTrack = ({ step, index, total, orientation }: StepProps): ReactElement => {
  const vertical = orientation === "vertical";
  const last = index === total - 1;
  return (
    <div className={vertical ? "flex flex-col items-center" : "flex items-center w-full"}>
      {!vertical && index > 0 && (
        <div className={cx("h-0.5 flex-1", lineColor(step.status, "before"))} />
      )}
      <StepIcon step={step} />
      {!last && (
        <div
          className={cx(
            vertical ? "w-0.5 flex-1 min-h-6 my-1" : "h-0.5 flex-1",
            lineColor(step.status, "after"),
          )}
        />
      )}
    </div>
  );
};

const Step = ({ step, index, total, orientation }: StepProps): ReactElement => {
  const vertical = orientation === "vertical";
  const muted = step.status === "skip" || step.status === "pending";
  return (
    <div
      className={
        vertical ? "flex gap-3" : "flex flex-col items-center text-center flex-1 min-w-[120px]"
      }
      role="listitem"
      style={{ animationDelay: `${index * 80}ms` }}
      data-animate=""
    >
      <StepTrack step={step} index={index} total={total} orientation={orientation} />
      <div className={vertical ? "pt-1 pb-4 min-w-0" : "mt-2 px-1"}>
        <span className={cx("text-sm font-medium block", muted && "text-base-content/65")}>
          {step.label}
        </span>
        {step.detail !== undefined && (
          <span className="text-sm text-base-content/65 block mt-0.5">{step.detail}</span>
        )}
      </div>
    </div>
  );
};

/** A vertical or horizontal step indicator of the scan progress. */
export const ScanProgress = ({
  steps,
  orientation = "vertical",
  id,
  className,
  ...rest
}: ScanProgressProps): ReactElement => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => mountOn(ref, inView), [steps]);
  return (
    <div
      ref={ref}
      id={id}
      className={cx(
        orientation === "vertical" ? "flex flex-col gap-0" : "flex items-start gap-0 px-1 py-2",
        className,
      )}
      role="list"
      {...rest}
    >
      {steps.map((step, index) => (
        <Step
          key={`${index}-${step.label}`}
          step={step}
          index={index}
          total={steps.length}
          orientation={orientation}
        />
      ))}
    </div>
  );
};
