/**
 * The states of the scan page without a result: scanning (queued, starting, running), missing, and
 * the scan form after a form post without JavaScript. Ports of `render_scanning/1` and
 * `render_not_found/1` of `ScanLive`. The failed state is in `failed-view.tsx`.
 */
import { m } from "@isagentready/i18n";
import type { ScanPage } from "@isagentready/scan-page/model";
import type { ScanPhase } from "@isagentready/scan-progress/client";
import { ScanProgress, stepStatusText } from "@isagentready/ui/atoms/scan-progress";
import { Button } from "@isagentready/ui/core/button";
import { EmptyState } from "@isagentready/ui/features/empty-state";
import { Hero } from "@isagentready/ui/features/hero";
import { ScanForm } from "@isagentready/ui/features/scan-form";
import { categoryIcon } from "@isagentready/ui/helpers";
import { useState, type ReactElement, type ReactNode } from "react";
import { ScanEntryForm } from "../../slots/scan-entry.tsx";
import { cx } from "./cx.ts";
import { categoryDesign, stepDesign, type PageCategory } from "./report-copy.ts";
import { DomainText } from "./report-header.tsx";
import type { PageFailure } from "./route-data.ts";
import {
  initialProgress,
  POLL_INTERVAL_MS,
  useLiveProgress,
  type LiveProgress,
  type PollScanState,
} from "./live-progress.ts";

/** The steps of `build_steps/0` for legacy scans, in the order of the scanner. */
const legacyStepCategories = [
  ["discovery", () => m.default_ai_content_discovery_8382e3c2()],
  ["structured_data", () => m.default_ai_search_signals_0758cefe()],
  ["semantics", () => m.default_content_semantics_d93b8f4b()],
  ["agent_protocols", () => m.default_agent_protocols_da5d0725()],
  ["security", () => m.default_security_trust_aa081401()],
  ["training_exposure", () => m.default_ai_training_exposure_ba65523a()],
] as const;

const legacyLabels = new Map<string, () => string>(legacyStepCategories);

type ProgressCategory = {
  readonly id: PageCategory["id"];
  readonly label: () => string;
  /** The label below the segment of the progress bar. */
  readonly short: () => string;
  readonly detail: () => string;
  readonly checkers: ReadonlyArray<string>;
};

/**
 * The four headline categories of methodology 2027-01 in the order of the report
 * (`version202701.categories`). The scanner runs `discovery` last, so the first step completes
 * last. A test keeps this order equal to the report order. The icon of each step comes from the
 * design system table (`categoryDesign`).
 */
const headlineProgressCategories = [
  {
    id: "access_discovery",
    label: () => m.scanner_access_and_discovery_d295a9ee(),
    short: () => stepDesign.find.label(),
    detail: () => m.web_robots_txt_sitemaps_llms_txt_and_d79ab462(),
    checkers: ["discovery"],
  },
  {
    id: "readable_content",
    label: () => m.scanner_readable_content_6d4d8afe(),
    short: () => stepDesign.read.label(),
    detail: () => m.web_fetchable_html_headings_and_structured_data_24b762ac(),
    checkers: ["structured_data", "semantics"],
  },
  {
    id: "interaction",
    label: () => m.scanner_interaction_26d58a69(),
    short: () => stepDesign.act.label(),
    detail: () => m.web_labelled_forms_semantic_buttons_and_machine_713a1fd6(),
    checkers: ["semantics"],
  },
  {
    id: "agent_interfaces",
    label: () => m.scanner_agent_interfaces_dc97bf10(),
    // "Agentinterfaces" is wider than a quarter of the card on a phone.
    short: () => m.web_interfaces_decba8a3(),
    detail: () => m.web_mcp_api_catalogs_and_agent_cards_b174a5d4(),
    checkers: ["agent_protocols", "security"],
  },
] as const satisfies ReadonlyArray<ProgressCategory>;

/** The steps of a page scan: a page has no Agent interfaces category. */
const pageProgressCategories: ReadonlyArray<ProgressCategory> = [
  { ...headlineProgressCategories[0], detail: m.web_robots_txt_for_this_page_and_6974d405 },
  {
    ...headlineProgressCategories[1],
    detail: m.web_fetchable_html_headings_and_structured_data_1b167625,
  },
  {
    ...headlineProgressCategories[2],
    detail: m.web_labelled_forms_semantic_buttons_and_machine_1588e8f5,
  },
];

const headlineCheckerLabels: ReadonlyMap<string, () => string> = new Map([
  ["structured_data", () => m.scanner_readable_content_6d4d8afe()],
  ["semantics", () => m.scanner_readable_content_6d4d8afe()],
  ["agent_protocols", () => m.scanner_agent_interfaces_dc97bf10()],
  ["security", () => m.scanner_agent_interfaces_dc97bf10()],
  ["discovery", () => m.scanner_access_and_discovery_d295a9ee()],
  ["training_exposure", () => m.scanner_ai_usage_preferences_739c7490()],
]);

/** The labels of the page steps. A checker of the signals has no step, so it has no label. */
const pageCheckerLabels: ReadonlyMap<string, () => string> = new Map(
  ["structured_data", "semantics", "discovery"].flatMap((checker) => {
    const label = headlineCheckerLabels.get(checker);
    return label === undefined ? [] : [[checker, label] as const];
  }),
);

/** The steps that a scan shows: a site scan, a page scan, or a scan before methodology 2027-01. */
type StepSet = "site" | "page" | "legacy";

const checkerLabels: Readonly<Record<StepSet, ReadonlyMap<string, () => string>>> = {
  site: headlineCheckerLabels,
  page: pageCheckerLabels,
  legacy: legacyLabels,
};

const isTerminalStep = (status: string | undefined): boolean =>
  status === "done" || status === "error";

const rawCategoryStatus = (
  steps: Readonly<Record<string, string>>,
  checkers: ReadonlyArray<string>,
): "done" | "error" | "active" | "pending" => {
  const statuses = checkers.map((id) => steps[id]);
  if (statuses.every(isTerminalStep)) {
    return statuses.some((status) => status === "error") ? "error" : "done";
  }
  return statuses.some((status) => status !== undefined) ? "active" : "pending";
};

/**
 * True when a step with these checkers can be the running step. The scanner runs one checker at a
 * time. If an earlier checker still has a stale "active" status (for example after a dropped
 * publish or against an older hub), only a step of the current checker runs.
 */
const mayRun = (checkers: ReadonlyArray<string>, current: string | null): boolean =>
  current === null || checkers.includes(current);

type ProgressStep = {
  readonly label: string;
  readonly status: string;
  readonly icon: string | undefined;
  /** The label below the segment of the progress bar. */
  readonly short?: string | undefined;
  /** What the step checks and how much it counts. */
  readonly detail?: string | undefined;
};

/** Marks a step done only after every checker feeding it finishes, with at most one step active. */
const headlineStepStatuses = (
  categories: ReadonlyArray<ProgressCategory>,
  steps: Readonly<Record<string, string>>,
  current: string | null,
): ReadonlyArray<ProgressStep> => {
  let hasActive = false;
  return categories.map((category) => {
    const raw = rawCategoryStatus(steps, category.checkers);
    const runs = raw === "active" && !hasActive && mayRun(category.checkers, current);
    const status = raw === "active" && !runs ? "pending" : raw;
    if (status === "active") {
      hasActive = true;
    }
    return {
      label: category.label(),
      short: category.short(),
      detail: category.detail(),
      status,
      icon: categoryDesign(category.id).icon,
    };
  });
};

/** The six legacy steps, with at most one step active: the step of the current checker. */
const legacyStepStatuses = (
  steps: Readonly<Record<string, string>>,
  current: string | null,
): ReadonlyArray<ProgressStep> => {
  let hasActive = false;
  return [...legacyLabels.keys()].map((id) => {
    const raw = steps[id] ?? "pending";
    const runs = raw === "active" && !hasActive && mayRun([id], current);
    if (runs) {
      hasActive = true;
    }
    return {
      label: legacyLabels.get(id)?.() ?? id,
      status: raw === "active" && !runs ? "pending" : raw,
      icon: categoryIcon(id),
    };
  });
};

/** The progress steps shown during a scan: its 2027-01 categories, or the six legacy categories. */
export const progressSteps = (progress: LiveProgress, set: StepSet): ReadonlyArray<ProgressStep> =>
  set === "legacy"
    ? legacyStepStatuses(progress.steps, progress.checker)
    : headlineStepStatuses(
        set === "page" ? pageProgressCategories : headlineProgressCategories,
        progress.steps,
        progress.checker,
      );

const checkerMessageSubtitle = (category: string, message: string | null): string => {
  if (message?.includes("timed out")) {
    return m.web_category_timed_out_c7fbc701({ category });
  }
  if (message?.includes("failed")) {
    return m.web_category_failed_a0ddf5c3({ category });
  }
  if (message?.includes("complete")) {
    return m.web_category_complete_71168879({ category });
  }
  return m.web_checking_category_166b165a({ category });
};

/** The translated subtitle for the current scan progress state. */
export const progressSubtitle = (progress: LiveProgress, set: StepSet): string => {
  if (progress.phase === "queued") {
    return progress.queuePosition >= 1
      ? m.web_queued_position_position_2b08b607({ position: progress.queuePosition })
      : m.default_waiting_to_start_a971186b();
  }
  if (progress.phase === "starting") {
    return m.web_starting_scanner_c421a951();
  }
  if (progress.phase === "completed") {
    return m.web_scan_complete_95e63c2d();
  }
  if (progress.checker !== null) {
    const label = checkerLabels[set].get(progress.checker)?.();
    if (label !== undefined) {
      return checkerMessageSubtitle(label, progress.message);
    }
  }
  if (progress.message?.includes("Fetching")) {
    return m.web_fetching_page_65a8bf48();
  }
  if (progress.message?.includes("Scan complete") || progress.percent >= 100) {
    return m.web_scan_complete_95e63c2d();
  }
  return m.default_scanning_1d948d5a();
};

/** The steps that the live region announces. */
type AnnouncedSteps = ReadonlyArray<{ readonly label: string; readonly status: string }>;

/**
 * The text of the live region after a progress change, or `null` when a screen reader must hear
 * nothing. The region announces each step with a new status, and nothing else: a new phase, a new
 * percentage, a new queue position or a new checker message gives no announcement. A step that
 * goes back to waiting gives no announcement.
 */
export const progressAnnouncement = (
  previous: AnnouncedSteps | null,
  current: AnnouncedSteps,
): string | null => {
  if (previous === null) {
    return null;
  }
  const changedSteps = current
    .filter((step, index) => step.status !== "pending" && previous[index]?.status !== step.status)
    .map((step) => `${step.label}: ${stepStatusText(step.status)}`);
  return changedSteps.length === 0 ? null : changedSteps.join(". ");
};

/** The progress key that changes only when the status of a step changes. */
const announcedKey = (steps: AnnouncedSteps): string => steps.map((step) => step.status).join("|");

/**
 * The text of the live region of the steps. The first state gives an empty region, so the region
 * exists before its first announcement. The text changes only with `progressAnnouncement`.
 */
const useProgressAnnouncement = (steps: AnnouncedSteps): string => {
  const key = announcedKey(steps);
  const [state, setState] = useState({ key, steps, text: "" });
  if (state.key !== key) {
    const text = progressAnnouncement(state.steps, steps) ?? state.text;
    setState({ key, steps, text });
    return text;
  }
  return state.text;
};

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

/** The line above the progress bar: the running step, or the phase when no step runs. */
const progressStepLabel = (
  progress: LiveProgress,
  steps: ReadonlyArray<ProgressStep>,
  set: StepSet,
): string => {
  const index = steps.findIndex((step) => step.status === "active");
  const step = steps[index];
  return step === undefined
    ? progressSubtitle(progress, set)
    : m.web_step_step_of_total_checking_category_733fec37({
        step: index + 1,
        total: steps.length,
        category: lowerFirst(step.label),
      });
};

type StepLook = { readonly pill: string; readonly marker: string; readonly icon: string | null };

const waitingLook: StepLook = {
  pill: "bg-base-300 text-muted",
  marker: "border-[1.5px] border-dashed border-field-border text-muted",
  icon: null,
};

const stepLooks: Readonly<Record<string, StepLook>> = {
  active: { ...waitingLook, pill: "bg-ink text-ink-content" },
  done: {
    pill: "bg-score-high-tint text-score-high-text",
    marker: "bg-score-high-tint text-score-high-text",
    icon: "ph-check-bold",
  },
  error: {
    pill: "bg-score-low-tint text-score-low-text",
    marker: "bg-score-low-tint text-score-low-text",
    icon: "ph-x-bold",
  },
};

const StepMarker = ({
  status,
  position,
}: {
  readonly status: string;
  readonly position: number;
}): ReactElement => {
  if (status === "active") {
    return (
      <span className="size-8 shrink-0 animate-spin rounded-full border-[3px] border-primary/20 border-t-primary motion-reduce:animate-none" />
    );
  }
  const look = stepLooks[status] ?? waitingLook;
  return (
    <span
      className={cx(
        "flex size-8 shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold leading-[14px]",
        look.marker,
      )}
    >
      {look.icon === null ? position : <span className={cx(look.icon, "size-4")} />}
    </span>
  );
};

const StepRow = ({
  step,
  position,
  last,
}: {
  readonly step: ProgressStep;
  readonly position: number;
  readonly last: boolean;
}): ReactElement => {
  const active = step.status === "active";
  const waiting = !active && stepLooks[step.status] === undefined;
  return (
    <li className="flex w-full gap-[18px]">
      <div className="flex w-8 shrink-0 flex-col items-center" aria-hidden="true">
        <StepMarker status={step.status} position={position} />
        {!last && <span className="mt-1.5 min-h-[34px] w-0.5 grow rounded-[2px] bg-border" />}
      </div>
      <div className={cx("min-w-0 flex-1", !last && "pb-[22px]")}>
        <div className="flex items-start justify-between gap-3 pt-1">
          <span
            className={cx(
              "min-w-0 break-words text-lg font-bold leading-6",
              waiting ? "text-muted" : "text-base-content",
            )}
          >
            {active ? m.web_checking_category_166b165a({ category: step.label }) : step.label}
          </span>
          <span
            className={cx(
              "shrink-0 rounded-full px-[9px] py-1 font-mono text-[10px] font-semibold uppercase leading-[13px] tracking-[0.06em]",
              (stepLooks[step.status] ?? waitingLook).pill,
            )}
          >
            {stepStatusText(step.status)}
          </span>
        </div>
        {step.detail !== undefined && (
          <p className="mt-0.5 text-sm leading-[150%] text-muted">{step.detail}</p>
        )}
      </div>
    </li>
  );
};

/** The queue and the start of a container: the states that Phoenix did not have. */
const WaitNotice = ({ progress }: { readonly progress: LiveProgress }): ReactElement | null => {
  const queued = progress.phase === "queued" && progress.queuePosition >= 1;
  if (!queued && progress.phase !== "starting") {
    return null;
  }
  return (
    <div
      className="mt-6 w-full rounded-[16px] border border-border bg-base-100 px-4 py-3"
      data-scan-wait={progress.phase}
    >
      <div className="flex items-start gap-3">
        <span
          className="ph-hourglass-bold mt-0.5 size-5 shrink-0 text-primary"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 text-left">
          <p className="text-sm font-semibold leading-5 text-base-content">
            {queued
              ? m.default_you_re_next_in_line_0bbb2620({ count: progress.queuePosition })
              : m.web_the_scanner_is_starting_this_can_316622fe()}
          </p>
          <p className="mt-0.5 text-xs leading-[150%] text-muted">
            {m.default_your_scan_will_start_shortly_2bc35f7e()}
          </p>
        </div>
      </div>
    </div>
  );
};

/** The card of a pending or running scan, with its live progress. */
export const ProgressCard = ({
  scan,
  queuePosition,
  stepSet,
  pollState,
  onTerminal,
  notice,
  heading,
  intro,
}: {
  /** A notice above the card. */
  readonly notice?: ReactNode;
  readonly scan: { readonly id: string; readonly status: string };
  readonly queuePosition: number;
  readonly stepSet: StepSet;
  readonly pollState?: PollScanState | undefined;
  readonly onTerminal: (phase: ScanPhase) => void;
  /** The heading of the page, with what the scan reads. */
  readonly heading: ReactNode;
  readonly intro: string;
}): ReactElement => {
  const status = scan.status === "pending" ? "pending" : "running";
  const progress = useLiveProgress(
    scan.id,
    initialProgress(status, queuePosition),
    onTerminal,
    pollState,
  );
  const steps = progressSteps(progress, stepSet);
  const stepHeading = progressStepLabel(progress, steps, stepSet);
  const announcement = useProgressAnnouncement(steps);
  return (
    <section className="content-product px-4 pb-16 pt-16 sm:px-6 sm:pt-24 lg:pb-20">
      {notice !== undefined && <div className="mx-auto w-full max-w-[744px]">{notice}</div>}
      <div className="mx-auto w-full max-w-[744px] rounded-[24px] border border-border bg-base-200 px-5 pb-8 pt-7 shadow-[0_30px_60px_-36px_#16181f1f] sm:px-9 sm:pb-9 sm:pt-8">
        {heading}
        <p className="mt-2.5 max-w-[560px] text-base leading-[155%] text-muted">{intro}</p>
        <WaitNotice progress={progress} />
        <p role="status" aria-live="polite" className="sr-only" data-scan-live-region="">
          {announcement}
        </p>
        <noscript>
          <meta httpEquiv="refresh" content={String(POLL_INTERVAL_MS / 1_000)} />
          <p className="mt-4 text-sm text-muted">
            {m.web_this_page_refreshes_every_seconds_seconds_56f9f979({
              seconds: POLL_INTERVAL_MS / 1_000,
            })}
          </p>
        </noscript>
        {progress.polling && (
          <p className="mt-4 text-xs text-muted" data-scan-polling="">
            {m.web_live_updates_are_not_available_the_cef48d22()}
          </p>
        )}
        <div className="mt-7 w-full">
          <p
            className="text-[15px] font-semibold leading-5 text-base-content"
            data-scan-step-label=""
          >
            {stepHeading}
          </p>
          {steps.length > 0 && (
            <ScanProgress
              id="scan-progress"
              steps={steps.map((step) => ({
                label: step.short ?? step.label,
                status: step.status,
              }))}
              className="mt-2.5 [&_.size-4]:hidden"
            />
          )}
        </div>
        {steps.length > 0 && (
          <ol className="mt-[30px]" data-scan-step-list="">
            {steps.map((step, index) => (
              <StepRow
                key={step.label}
                step={step}
                position={index + 1}
                last={index === steps.length - 1}
              />
            ))}
          </ol>
        )}
      </div>
    </section>
  );
};

/** The type of the heading of a scan in progress. */
export const progressHeading =
  "font-display text-[38px] font-extrabold leading-none tracking-[-0.03em] text-base-content sm:mt-[18px] sm:text-[52px]";

/** `render_scanning/1` with the live progress. */
export const ScanningView = ({
  page,
  notice,
  onTerminal,
}: {
  readonly page: ScanPage;
  readonly notice?: ReactNode;
  readonly onTerminal: (phase: ScanPhase) => void;
}): ReactElement => (
  <ProgressCard
    scan={page.scan}
    queuePosition={page.queue_position}
    stepSet={page.scan.progress_steps === "reported" ? "site" : "legacy"}
    onTerminal={onTerminal}
    notice={notice}
    heading={
      <h1 className={progressHeading}>
        <span>{m.default_scanning_e933f5c4()}</span>{" "}
        <span className="text-primary hyphens-none wrap-anywhere">
          <DomainText domain={page.domain} />
        </span>
      </h1>
    }
    intro={m.web_we_fetch_your_site_the_way_bc6fd3ba()}
  />
);

/** `render_not_found/1`. */
export const MissingView = ({
  domain,
  locale,
}: {
  readonly domain: string | null;
  readonly locale: string;
}): ReactElement => (
  <EmptyState
    icon="ph-magnifying-glass-bold"
    editorial
    headingLevel="h1"
    title={m.web_scan_not_found_44055113()}
    description={
      domain === null
        ? m.default_this_page_does_not_exist_af1ef6c9()
        : m.web_no_scan_results_found_for_domain_280082ae({ domain })
    }
    className={domain !== null ? "[&>div:last-child]:w-full" : undefined}
  >
    {domain !== null ? (
      <ScanEntryForm
        key={domain}
        locale={locale}
        value={domain}
        placeholder={m.default_enter_website_url_ef09c32b()}
        buttonText={m.web_scan_now_1d74dd36()}
        toolName={null}
        className="mx-auto"
      />
    ) : (
      <Button href={`/${locale}/`} variant="primary" icon="ph-scan-bold">
        {m.default_scan_a_website_1240d944()}
      </Button>
    )}
  </EmptyState>
);

/** The scan form with the error of a form post without JavaScript. */
export const ScanFormView = ({
  locale,
  value,
  error,
  target,
}: {
  /** The form scans one page. */
  readonly target?: "page" | undefined;
  readonly locale: string;
  readonly value: string;
  readonly error: string;
}): ReactElement => (
  <Hero
    size="lg"
    editorial
    title={target === "page" ? m.web_scan_a_page_bb259134() : m.default_scan_a_website_1240d944()}
  >
    {/* The hero centers its text. An error of two lines reads from its icon. */}
    <div
      className="max-w-2xl mx-auto w-full [&_[role=alert]]:text-left [&_[role=alert]>span]:shrink-0"
      data-scan-form-error=""
    >
      <ScanForm
        action={`/${locale}/scan`}
        method="post"
        name="scan[url]"
        placeholder={m.default_enter_website_url_ef09c32b()}
        buttonText={target === "page" ? m.web_scan_this_page_5dd98b21() : m.web_scan_now_1d74dd36()}
        value={value}
        error={error}
        toolName={null}
      />
      {target === "page" && (
        <input type="hidden" form="scan-form" name="scan[target]" value="page" />
      )}
    </div>
  </Hero>
);

/** The page data could not load: the limit of the visitor, or the API. */
export const FailureView = ({ failure }: { readonly failure: PageFailure }): ReactElement =>
  failure.kind === "rate-limited" ? (
    <EmptyState
      icon="ph-clock-bold"
      editorial
      headingLevel="h1"
      title={m.default_too_many_requests_2c627094()}
      description={m.default_you_ve_submitted_too_many_requests_70e0562f()}
    />
  ) : (
    <EmptyState
      icon="ph-warning-bold"
      editorial
      headingLevel="h1"
      title={m.default_something_went_wrong_please_try_again_d3709005()}
    />
  );
