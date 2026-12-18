/** The progress of the five setup steps. Port of `verification_progress/1` and `setup_progress/1`. */
import { Icon } from "@isagentready/ui/core/icon";
import type { ReactElement, ReactNode } from "react";
import { monitoringCopy, say } from "./copy.ts";
import type { Locale } from "./paths.ts";

type StepStatus = "done" | "current" | "next";

const circles: Readonly<Record<StepStatus, string>> = {
  done: "bg-primary text-primary-content",
  current: "bg-ink text-ink-content shadow-[0_0_0_4px] shadow-primary/20",
  next: "border border-[var(--field-border)] text-muted",
};

const statusOf = (index: number, current: number): StepStatus => {
  if (index < current) {
    return "done";
  }
  return index === current ? "current" : "next";
};

const announcement = (status: StepStatus, locale: Locale): string | null => {
  const copy = monitoringCopy.verification_copy;
  const states = { done: copy.completed_state, current: copy.current_state, next: null };
  const state = states[status];
  return state === null ? null : `${say(state, locale)}: `;
};

const StepItem = ({
  step,
  index,
  status,
  last,
  locale,
}: {
  readonly step: string;
  readonly index: number;
  readonly status: StepStatus;
  readonly last: boolean;
  readonly locale: Locale;
}): ReactElement => {
  const prefix = announcement(status, locale);
  return (
    <li
      aria-current={status === "current" ? "step" : undefined}
      className={`flex min-w-0 items-center gap-3.5 ${last ? "" : "lg:grow"}`}
    >
      <span className="flex min-w-0 items-center gap-2.5 xl:shrink-0">
        <span
          aria-hidden="true"
          className={`flex size-[30px] shrink-0 items-center justify-center rounded-full font-mono text-xs leading-[14px] font-bold ${circles[status]}`}
        >
          {status === "done" ? <Icon name="ph-check-bold" className="size-3.5" /> : index}
        </span>
        <span
          className={`min-w-0 text-xs leading-[18px] xl:text-sm ${status === "next" ? "font-medium text-muted" : "font-bold"}`}
        >
          {prefix !== null && <span className="sr-only">{prefix}</span>}
          {step}
        </span>
      </span>
      {!last && (
        <span
          aria-hidden="true"
          className={`hidden h-0.5 min-w-3 grow rounded-[2px] lg:block ${status === "done" ? "bg-primary" : "bg-base-content/12"}`}
        />
      )}
    </li>
  );
};

/** The five steps on one card. A phone shows the number and the name of the current step. */
const SetupSteps = ({
  id,
  locale,
  steps,
  current,
  label,
  mobileStep,
}: {
  readonly id: string;
  readonly locale: Locale;
  readonly steps: ReadonlyArray<string>;
  readonly current: number;
  readonly label: string;
  readonly mobileStep: string;
}): ReactElement => (
  <nav
    id={id}
    aria-label={label}
    className="min-w-0 rounded-[20px] border border-border bg-base-200 px-4 py-4 font-body text-base-content sm:px-6 sm:py-5"
  >
    <div className="flex items-center gap-3 sm:hidden" aria-hidden="true">
      <span className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-ink font-mono text-xs leading-[14px] font-bold text-ink-content shadow-[0_0_0_4px] shadow-primary/20">
        {current}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-sm leading-[18px] font-bold break-words">{steps[current - 1]}</span>
        <span className="text-xs leading-4 text-muted">{mobileStep}</span>
      </span>
    </div>
    <ol className="sr-only sm:not-sr-only sm:flex sm:items-center sm:gap-3.5">
      {steps.map((step, offset) => (
        <StepItem
          key={step}
          step={step}
          index={offset + 1}
          status={statusOf(offset + 1, current)}
          last={offset === steps.length - 1}
          locale={locale}
        />
      ))}
    </ol>
  </nav>
);

type Label = Parameters<typeof say>[0];

/** The page of one setup step: the heading, the explanation, the progress and the content. */
export const SetupFrame = ({
  id,
  label,
  locale,
  heading,
  body,
  current,
  copy,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly locale: Locale;
  readonly heading: string;
  readonly body: string;
  readonly current: number;
  readonly copy: {
    readonly steps: ReadonlyArray<Label>;
    readonly progress_label: Label;
    readonly mobile_step: Label;
  };
  readonly children: ReactNode;
}): ReactElement => (
  <section
    id={id}
    aria-label={label}
    className="content-product flex min-w-0 flex-col gap-[18px] px-5 pt-6 pb-24 font-body text-base-content sm:px-6 sm:pt-12"
  >
    <header className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-12">
      <h1
        id={`${id}-heading`}
        tabIndex={-1}
        className="min-w-0 font-display text-[34px] leading-[104%] font-extrabold tracking-[-0.03em] text-balance outline-none wrap-anywhere sm:text-[44px]"
      >
        {heading}
      </h1>
      <p className="max-w-xl text-[15px] leading-[155%] text-muted lg:w-[400px] lg:shrink-0">
        {body}
      </p>
    </header>
    <SetupSteps
      id={`${id}-progress`}
      locale={locale}
      steps={copy.steps.map((step) => say(step, locale))}
      current={current}
      label={say(copy.progress_label, locale)}
      mobileStep={say(copy.mobile_step, locale)}
    />
    {children}
  </section>
);
