import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { bandColor, type ScoreBand } from "../lib/helpers.tsx";

/**
 * The state of a step. `passed` and `failed` belong to a gate. A `scored`
 * step colors its value with the band of its score. A `not_reached` step is a
 * step that the scan did not reach.
 */
export type JourneyState =
  | { readonly kind: "passed" }
  | { readonly kind: "failed" }
  | { readonly kind: "scored"; readonly band: ScoreBand | null }
  | { readonly kind: "not_reached" };

export type JourneyStep = {
  readonly id: string;
  readonly label: string;
  /** The Phosphor icon of the step. */
  readonly icon: string;
  /** The state text from the small breakpoint, for example "passed", "100 · 70" or "not reached". */
  readonly value: string;
  /** The state text of the row on a phone, for example "100 · A". The default is `value`. */
  readonly compactValue?: string | undefined;
  /** The longer state text of the row on a phone when the row is wide enough, for example "Interaction 100 · Agent interfaces 70". */
  readonly detailValue?: string | undefined;
  readonly state: JourneyState;
};

export type JourneyStripProps = Omit<HTMLAttributes<HTMLOListElement>, "className" | "children"> & {
  readonly steps: ReadonlyArray<JourneyStep>;
  /** The accessible name of the list, for example "Agent journey". */
  readonly label: string;
  readonly className?: string | undefined;
};

/** The tint of a scored row on a phone. From the small breakpoint the card stays neutral. */
const rowTints: Readonly<Record<ScoreBand, string>> = {
  green: "max-sm:bg-success/10",
  orange: "max-sm:bg-warning/10",
  red: "max-sm:bg-error/10",
};

const cardClass = (state: JourneyState): string => {
  switch (state.kind) {
    case "passed":
      return "border-primary/25 bg-base-100";
    case "failed":
      return "border-error/25 bg-base-100";
    case "scored":
      return cx(
        "border-border bg-base-100",
        state.band === null ? "max-sm:bg-base-content/[0.04]" : rowTints[state.band],
      );
    case "not_reached":
      return "border-dashed border-base-content/20 bg-base-100/50 text-muted";
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
};

const valueClass = (state: JourneyState): string => {
  switch (state.kind) {
    case "passed":
      return "text-primary";
    case "failed":
      return "text-error";
    case "scored":
      return cx("font-bold", state.band === null ? "text-muted" : bandColor(state.band));
    case "not_reached":
      return "text-muted";
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
};

const iconOf = (step: JourneyStep): string => {
  switch (step.state.kind) {
    case "passed":
      return "ph-check-circle-bold";
    case "failed":
      return "ph-x-circle-bold";
    default:
      return step.icon;
  }
};

const iconTone = (state: JourneyState): string => {
  switch (state.kind) {
    case "passed":
      return "text-primary";
    case "failed":
      return "text-error";
    case "scored":
      return state.band === null ? "text-muted" : bandColor(state.band);
    case "not_reached":
      return "text-muted";
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
};

/** The arrow between two steps: a small centered down arrow on a phone, a right arrow from the small breakpoint. */
const Connector = (): ReactElement => (
  <>
    <span
      className="ph-caret-down-bold size-3 self-center text-muted sm:hidden"
      aria-hidden="true"
    />
    <span className="ph-caret-right-bold hidden size-4 text-muted sm:block" aria-hidden="true" />
  </>
);

/** The state of a step: one text from the small breakpoint, and the compact or the detail text on a phone. */
const StepValue = ({ step }: { readonly step: JourneyStep }): ReactElement => {
  const compact = step.compactValue ?? step.value;
  const className = cx(
    "tabular-nums text-right text-[13px] font-semibold leading-[18px] sm:text-left",
    valueClass(step.state),
  );
  return (
    <>
      <span data-value="wide" className={cx(className, "hidden sm:inline")}>
        {step.value}
      </span>
      {step.detailValue === undefined ? (
        <span data-value="compact" className={cx(className, "sm:hidden")}>
          {compact}
        </span>
      ) : (
        <>
          <span
            data-value="detail"
            className={cx(className, "hidden whitespace-nowrap max-sm:@min-[22rem]:inline")}
          >
            {step.detailValue}
          </span>
          <span data-value="compact" className={cx(className, "hidden max-sm:@max-[22rem]:inline")}>
            {compact}
          </span>
        </>
      )}
    </>
  );
};

/**
 * The steps of an agent, from the gate to the last step, each with its state.
 * On a phone each step is a full-width row with a small down arrow between the
 * rows; from the small breakpoint the steps form one row of warm cards with a
 * right arrow.
 */
export const JourneyStrip = ({
  steps,
  label,
  className,
  ...rest
}: JourneyStripProps): ReactElement => (
  <ol
    aria-label={label}
    data-journey-strip=""
    className={cx("flex w-full flex-col gap-2 sm:flex-row sm:items-stretch sm:gap-2", className)}
    {...rest}
  >
    {steps.map((step, index) => (
      <li
        key={step.id}
        data-journey-step={step.id}
        data-state={step.state.kind}
        className="max-sm:@container flex w-full flex-col items-stretch gap-1 sm:flex-1 sm:flex-row sm:items-center sm:gap-2"
      >
        {index > 0 && <Connector />}
        <span
          data-journey-row=""
          className={cx(
            "flex min-h-11 w-full items-center justify-between gap-3 rounded-[14px] border px-4 py-3 text-sm sm:min-h-[112px] sm:w-auto sm:flex-1 sm:flex-col sm:items-start sm:justify-between sm:gap-3",
            cardClass(step.state),
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={cx(iconOf(step), "size-4 shrink-0 sm:size-5", iconTone(step.state))}
              aria-hidden="true"
            />
            <span
              data-step-label=""
              className={cx(
                "font-display text-[22px] font-extrabold leading-[105%] tracking-tight sm:text-[32px]",
                step.state.kind === "not_reached" ? "text-muted" : "text-base-content",
              )}
            >
              {step.label}
            </span>
          </span>
          <StepValue step={step} />
        </span>
      </li>
    ))}
  </ol>
);
