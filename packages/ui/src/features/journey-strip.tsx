import { Fragment, type HTMLAttributes, type ReactElement } from "react";
import { cx } from "../lib/cx.ts";

/**
 * The state of a step. `passed` and `failed` belong to a gate. A `scored` step shows the points
 * that it earned. `unscored` is a step without points, for example when no category applies. A
 * `not_reached` step is a step that the scan did not reach.
 */
export type JourneyState =
  | { readonly kind: "passed"; readonly label: string }
  | { readonly kind: "failed"; readonly label: string }
  | { readonly kind: "scored"; readonly points: string }
  | { readonly kind: "unscored"; readonly label: string }
  | { readonly kind: "not_reached"; readonly label: string };

export type JourneyStep = {
  readonly id: string;
  readonly label: string;
  /** One line about what the scan found in the step. */
  readonly detail?: string | null | undefined;
  readonly state: JourneyState;
};

export type JourneyStripProps = Omit<HTMLAttributes<HTMLOListElement>, "className" | "children"> & {
  readonly steps: ReadonlyArray<JourneyStep>;
  /** The accessible name of the list, for example "Agent journey". */
  readonly label: string;
  readonly className?: string | undefined;
};

const cardClasses: Readonly<Record<JourneyState["kind"], string>> = {
  passed: "border border-border bg-base-200",
  failed: "border-[1.5px] border-score-low/60 bg-score-low-tint",
  scored: "border border-border bg-base-200",
  unscored: "border border-border bg-base-200",
  not_reached: "border-[1.5px] border-dashed border-[var(--field-border)]",
};

const chipClasses: Readonly<Record<Exclude<JourneyState["kind"], "scored">, string>> = {
  passed: "border-score-high/65 bg-score-high-tint text-score-high-text",
  failed: "border-score-low-text bg-score-low-text text-base-200",
  unscored: "border-border bg-base-300 text-base-content",
  not_reached: "border-[var(--field-border)] text-muted",
};

const StepState = ({ state }: { readonly state: JourneyState }): ReactElement =>
  state.kind === "scored" ? (
    <span
      data-value=""
      className="font-mono text-xs font-semibold uppercase leading-4 text-base-content"
    >
      {state.points}
    </span>
  ) : (
    <span
      data-value=""
      className={cx(
        "inline-flex items-center rounded-full border px-2 py-[3px] font-mono text-[10px] font-semibold uppercase leading-[13px] tracking-[0.06em]",
        chipClasses[state.kind],
      )}
    >
      {state.label}
    </span>
  );

/** The arrow between two steps. It points down on a phone, where the steps stack. */
const Connector = (): ReactElement => (
  <li
    role="presentation"
    aria-hidden="true"
    className="flex shrink-0 items-center justify-center text-muted lg:w-5"
  >
    <span className="ph-arrow-right-bold size-4 max-lg:rotate-90" />
  </li>
);

/** The steps of an agent, from the gate to the last step, each with its state. */
export const JourneyStrip = ({
  steps,
  label,
  className,
  ...rest
}: JourneyStripProps): ReactElement => (
  <ol
    aria-label={label}
    data-journey-strip=""
    className={cx("flex w-full flex-col gap-1.5 lg:flex-row lg:items-stretch", className)}
    {...rest}
  >
    {steps.map((step, index) => (
      <Fragment key={step.id}>
        {index > 0 && <Connector />}
        <li
          data-journey-step={step.id}
          data-state={step.state.kind}
          className={cx(
            "flex min-w-0 flex-col gap-2 rounded-[16px] p-[18px] lg:flex-1 lg:basis-0",
            cardClasses[step.state.kind],
          )}
        >
          <span
            data-step-label=""
            className={cx(
              "font-display text-[28px] font-extrabold leading-none tracking-[-0.02em] lg:mt-1.5",
              step.state.kind === "not_reached" ? "text-muted" : "text-base-content",
            )}
          >
            {step.label}
          </span>
          {step.detail !== null && step.detail !== undefined && step.detail !== "" && (
            <span className="text-[13px] leading-[145%] break-words text-muted">{step.detail}</span>
          )}
          <span className="mt-auto flex items-center pt-1">
            <StepState state={step.state} />
          </span>
        </li>
      </Fragment>
    ))}
  </ol>
);
