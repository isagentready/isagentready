/**
 * The states of the scan page without a result: scanning (queued, starting, running), failed or
 * canceled, missing, and the scan form after a form post without JavaScript. Ports of
 * `render_scanning/1`, `render_failed/1` and `render_not_found/1` of `ScanLive`.
 */
import { getLocale, m, type Locale } from "@isagentready/i18n";
import type { FailureKind, ScanPage } from "@isagentready/scan-page/model";
import type { ScanPhase } from "@isagentready/scan-progress/client";
import { ScanProgress, stepStatusText } from "@isagentready/ui/atoms/scan-progress";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Button } from "@isagentready/ui/core/button";
import { EmptyState } from "@isagentready/ui/features/empty-state";
import { Hero } from "@isagentready/ui/features/hero";
import { ScanForm } from "@isagentready/ui/features/scan-form";
import { categoryIcon } from "@isagentready/ui/helpers";
import { useState, type ReactElement } from "react";
import { ScanEntryForm } from "../../slots/scan-entry.tsx";
import { failureSuggestions } from "./copy.ts";
import { categoryDesign } from "./report-copy.ts";
import type { PageFailure } from "./route-data.ts";
import {
  initialProgress,
  POLL_INTERVAL_MS,
  useLiveProgress,
  type LiveProgress,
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
    checkers: ["discovery"],
  },
  {
    id: "readable_content",
    label: () => m.scanner_readable_content_6d4d8afe(),
    checkers: ["structured_data", "semantics"],
  },
  {
    id: "interaction",
    label: () => m.scanner_interaction_26d58a69(),
    checkers: ["semantics"],
  },
  {
    id: "agent_interfaces",
    label: () => m.scanner_agent_interfaces_dc97bf10(),
    checkers: ["agent_protocols", "security"],
  },
] as const;

const headlineCheckerLabels: ReadonlyMap<string, () => string> = new Map([
  ["structured_data", () => m.scanner_readable_content_6d4d8afe()],
  ["semantics", () => m.scanner_readable_content_6d4d8afe()],
  ["agent_protocols", () => m.scanner_agent_interfaces_dc97bf10()],
  ["security", () => m.scanner_agent_interfaces_dc97bf10()],
  ["discovery", () => m.scanner_access_and_discovery_d295a9ee()],
  ["training_exposure", () => m.scanner_ai_usage_preferences_739c7490()],
]);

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

/** Marks a step done only after every checker feeding it finishes, with at most one step active. */
const headlineStepStatuses = (
  steps: Readonly<Record<string, string>>,
  current: string | null,
): ReadonlyArray<{ readonly label: string; readonly status: string; readonly icon: string }> => {
  let hasActive = false;
  return headlineProgressCategories.map((category) => {
    const raw = rawCategoryStatus(steps, category.checkers);
    const runs = raw === "active" && !hasActive && mayRun(category.checkers, current);
    const status = raw === "active" && !runs ? "pending" : raw;
    if (status === "active") {
      hasActive = true;
    }
    return {
      label: category.label(),
      status,
      icon: categoryDesign(category.id).icon,
    };
  });
};

/** The six legacy steps, with at most one step active: the step of the current checker. */
const legacyStepStatuses = (
  steps: Readonly<Record<string, string>>,
  current: string | null,
): ReadonlyArray<{
  readonly label: string;
  readonly status: string;
  readonly icon: string | undefined;
}> => {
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

/** The progress steps shown during a scan: four 2027-01 categories, or the six legacy categories. */
export const progressSteps = (
  progress: LiveProgress,
  reported: boolean,
): ReadonlyArray<{
  readonly label: string;
  readonly status: string;
  readonly icon: string | undefined;
}> =>
  reported
    ? headlineStepStatuses(progress.steps, progress.checker)
    : legacyStepStatuses(progress.steps, progress.checker);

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
export const progressSubtitle = (progress: LiveProgress, reported: boolean): string => {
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
    const labelMap = reported ? headlineCheckerLabels : legacyLabels;
    const label = labelMap.get(progress.checker)?.();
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

type ScanStateCopy = {
  readonly scanningSubtitle: string;
  readonly stepLabel: (step: number, total: number, label: string) => string;
  readonly stepDetails: ReadonlyArray<string>;
  readonly statusLabels: Readonly<Record<string, string>>;
  readonly failedHeading: string;
  readonly reachTitle: (domain: string) => string;
  readonly failureLead: (kind: FailureKind | null) => string;
  readonly tryHeading: string;
  readonly scanAnotherSite: string;
  readonly scannerIdentityHint: string;
  readonly failedNotBlockedHeading: string;
  readonly failedBadge: string;
  readonly failedTitle: string;
  readonly failedBody: string;
  readonly failedAction: string;
  readonly notMeasurableBadge: string;
  readonly notMeasurableTitle: string;
  readonly notMeasurableBody: string;
  readonly notMeasurableAction: string;
};

const scanStateCopy: Readonly<Record<Locale, ScanStateCopy>> = {
  en: {
    scanningSubtitle:
      "We fetch your site the way crawlers do: plain HTTP, no browser, no cookies. Then we score what we find.",
    stepLabel: (step, total, label) => `Step ${step} of ${total}: ${label}`,
    stepDetails: [
      "robots.txt, sitemaps, llms.txt and canonical URLs. Runs last, after the other checks. 35% of the score.",
      "Fetchable HTML, headings and structured data. 35% of the score.",
      "Labelled forms, semantic buttons and machine actions. 15% of the score.",
      "MCP, API catalogs and agent cards. Counts only when it applies. 15% of the score.",
    ],
    statusLabels: {
      pending: "WAITING",
      active: "RUNNING",
      done: "DONE",
      error: "ERROR",
      skip: "SKIPPED",
    },
    failedHeading: "Something got in the way.",
    reachTitle: (domain) => `We could not reach ${domain}`,
    failureLead: (kind) =>
      kind === "blocked"
        ? "The site blocked the scan. Nothing was scored, so this does not count against the site."
        : kind === "not_found"
          ? "We could not find this site. Check the domain and try again."
          : "The scan did not finish. Nothing was scored, so this does not count against the site.",
    tryHeading: "What you can try",
    scanAnotherSite: "Scan another site",
    scannerIdentityHint:
      "Scanner identity: user agents and JA4 fingerprint. Outbound IP addresses are not fixed.",
    failedNotBlockedHeading: "Failed is not blocked",
    failedBadge: "FAILED",
    failedTitle: "No answer at all",
    failedBody: "Timeout, DNS or TLS error. Nothing reached our scanner.",
    failedAction: "→ Retry the scan",
    notMeasurableBadge: "NOT MEASURABLE",
    notMeasurableTitle: "Blocked by a challenge",
    notMeasurableBody: "A bot challenge or WAF replied. We report the gate, not a score.",
    notMeasurableAction: "→ Open the gate report",
  },
  nl: {
    scanningSubtitle:
      "We halen je site op zoals crawlers dat doen: gewone HTTP, geen browser, geen cookies. Daarna scoren we wat we vinden.",
    stepLabel: (step, total, label) => `Stap ${step} van ${total}: ${label}`,
    stepDetails: [
      "robots.txt, sitemaps, llms.txt en canonieke URL's. Draait als laatste, na de andere controles. 35% van de score.",
      "Ophaalbare HTML, koppen en gestructureerde data. 35% van de score.",
      "Gelabelde formulieren, semantische knoppen en machine-acties. 15% van de score.",
      "MCP, API-catalogi en agentkaarten. Telt alleen wanneer het van toepassing is. 15% van de score.",
    ],
    statusLabels: {
      pending: "WACHTEND",
      active: "BEZIG",
      done: "KLAAR",
      error: "FOUT",
      skip: "OVERGETSLAGEN",
    },
    failedHeading: "Er ging iets mis.",
    reachTitle: (domain) => `We konden ${domain} niet bereiken`,
    failureLead: (kind) =>
      kind === "blocked"
        ? "De site blokkeerde de scan. Er is niets gescoord, dus dit telt niet mee voor de site."
        : kind === "not_found"
          ? "We konden deze site niet vinden. Controleer het domein en probeer het opnieuw."
          : "De scan is niet afgerond. Er is niets gescoord, dus dit telt niet mee voor de site.",
    tryHeading: "Wat je kunt proberen",
    scanAnotherSite: "Scan een andere site",
    scannerIdentityHint:
      "Scanneridentiteit: user agents en JA4-fingerprint. Uitgaande IP-adressen zijn niet vast.",
    failedNotBlockedHeading: "Mislukt is niet geblokkeerd",
    failedBadge: "MISLUKT",
    failedTitle: "Geen antwoord",
    failedBody: "Time-out, DNS- of TLS-fout. Niets bereikte onze scanner.",
    failedAction: "→ Probeer de scan opnieuw",
    notMeasurableBadge: "NIET MEETBAAR",
    notMeasurableTitle: "Geblokkeerd door een uitdaging",
    notMeasurableBody:
      "Een botuitdaging of WAF antwoordde. We rapporteren de toegangspoort, geen score.",
    notMeasurableAction: "→ Open het toegangspoortrapport",
  },
};

const scanStateCopyFor = (locale: Locale): ScanStateCopy => scanStateCopy[locale];

const statusPillClass = (status: string): string => {
  switch (status) {
    case "active":
      return "bg-ink text-ink-content";
    case "done":
      return "bg-score-high-tint text-score-high-text";
    case "error":
      return "bg-score-low-tint text-score-low-text";
    default:
      return "bg-base-300 text-muted";
  }
};

const statusNumberClass = (status: string): string => {
  switch (status) {
    case "active":
      return "border-primary text-base-content";
    case "done":
      return "border-score-high/70 text-score-high-text";
    case "error":
      return "border-score-low/55 text-score-low-text";
    default:
      return "border-base-content/20 text-muted";
  }
};

const statusLabelClass = (status: string): string =>
  status === "active" || status === "done" || status === "error"
    ? "text-base-content"
    : "text-muted";

const progressStepLabel = (
  progress: LiveProgress,
  steps: ReadonlyArray<{ readonly label: string; readonly status: string }>,
  reported: boolean,
  copy: ScanStateCopy,
): string => {
  const activeIndex = steps.findIndex((step) => step.status === "active");
  const activeStep = activeIndex >= 0 ? steps[activeIndex] : undefined;
  if (activeStep !== undefined) {
    return copy.stepLabel(activeIndex + 1, steps.length, activeStep.label);
  }
  return progressSubtitle(progress, reported);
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

/** `render_scanning/1` with the live progress. */
export const ScanningView = ({
  page,
  onTerminal,
}: {
  readonly page: ScanPage;
  readonly onTerminal: (phase: ScanPhase) => void;
}): ReactElement => {
  const locale = getLocale();
  const copy = scanStateCopyFor(locale);
  const status = page.scan.status === "pending" ? "pending" : "running";
  const progress = useLiveProgress(
    page.scan.id,
    initialProgress(status, page.queue_position),
    onTerminal,
  );
  const reported = page.scan.progress_steps === "reported";
  const steps = progressSteps(progress, reported);
  const stepHeading = progressStepLabel(progress, steps, reported, copy);
  const announcement = useProgressAnnouncement(steps);
  return (
    <section className="content-product px-4 py-12 sm:px-6 sm:py-20" data-paper-section="a3TL">
      <div className="mx-auto w-full max-w-3xl rounded-[20px] border border-border bg-base-200 p-7 shadow-sm sm:p-9">
        <h1 className="font-display text-4xl font-extrabold leading-[100%] tracking-[-0.035em] text-base-content sm:text-[52px]">
          <span>{m.default_scanning_e933f5c4()}</span>{" "}
          <span className="break-words text-primary">{page.domain}</span>
        </h1>
        <p className="mt-3 max-w-[560px] text-base leading-[155%] text-muted">
          {copy.scanningSubtitle}
        </p>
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
            <div className="mt-4">
              <ScanProgress id="scan-progress" steps={steps} orientation="vertical" />
            </div>
          )}
        </div>
        {steps.length > 0 && (
          <ol className="mt-7 divide-y divide-border border-t border-border" data-scan-step-list="">
            {steps.map((step, index) => {
              const detail = reported ? copy.stepDetails[index] : undefined;
              return (
                <li key={`${index}-${step.label}`} className="flex items-start gap-3.5 py-3.5">
                  <span
                    className={`flex size-7 shrink-0 items-center justify-center rounded-full border border-dashed font-mono text-xs font-semibold leading-[14px] ${statusNumberClass(step.status)}`}
                    aria-hidden="true"
                  >
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <span
                        className={`min-w-0 break-words text-lg font-bold leading-6 ${statusLabelClass(step.status)}`}
                      >
                        {step.label}
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 font-mono text-[10px] font-semibold uppercase leading-[13px] tracking-[0.06em] ${statusPillClass(step.status)}`}
                      >
                        {copy.statusLabels[step.status] ?? step.status.toUpperCase()}
                      </span>
                    </div>
                    {detail !== undefined && (
                      <p className="mt-1 text-sm leading-[150%] text-muted">{detail}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
};

/** `error_description/2`. A canceled scan has no stored text. */
const failureText = (page: ScanPage): string => {
  if (page.scan.error_message !== null) {
    return page.scan.error_message;
  }
  return page.scan.status === "canceled"
    ? m.default_scan_canceled_8de1a53d()
    : m.default_an_unexpected_error_occurred_73e9e18a();
};

const scanRef = (page: ScanPage): string => {
  const short = `scan_${page.scan.id.slice(0, 6)}`;
  const completed = page.scan.completed_at;
  return completed === null ? short : `${short}, ${completed.slice(0, 16).replace("T", " ")} UTC`;
};

/** `render_failed/1`. "Try Again" posts the domain to the scan form. */
export const FailedView = ({
  page,
  formAction,
}: {
  readonly page: ScanPage;
  readonly formAction: string;
}): ReactElement => {
  const locale = getLocale();
  const copy = scanStateCopyFor(locale);
  const kind: FailureKind | null = page.scan.failure_kind;
  const suggestions = failureSuggestions(kind);
  return (
    <div
      className="mx-auto w-full max-w-3xl space-y-6"
      data-paper-section="a3V6"
      data-scan-failed={page.scan.status}
    >
      <section className="rounded-[20px] border border-border bg-base-200 p-7 sm:p-9">
        <h1 className="sr-only">{m.web_scan_failed_afb22a17()}</h1>
        <h2 className="font-display text-2xl font-extrabold leading-[104%] tracking-[-0.02em] text-base-content">
          {copy.failedHeading}
        </h2>
        <div className="mt-5 rounded-[16px] border border-score-low/25 bg-score-low-tint p-5">
          <div className="flex items-start gap-3.5">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-score-low-text text-white">
              <span className="ph-warning-bold size-5" aria-hidden="true" />
            </div>
            <h3 className="min-w-0 break-words text-[20px] font-bold leading-[26px] text-base-content">
              {copy.reachTitle(page.domain)}
            </h3>
          </div>
          <p className="mt-3.5 text-sm leading-[155%] text-base-content">
            {copy.failureLead(kind)}
          </p>
          <div
            className="mt-3.5 rounded-[14px] bg-[#14171E] px-4 py-3 font-mono text-xs leading-[1.6] text-[#E8E9EC]"
            data-scan-error-detail=""
          >
            <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 whitespace-pre-wrap">
              <span className="text-[#F58A7C]">error</span>
              <span className="min-w-0 break-words">{failureText(page)}</span>
              <span className="text-[#A3AAB9]">url</span>
              <span className="min-w-0 break-all">{`https://${page.domain}/`}</span>
              <span>ref</span>
              <span className="min-w-0 break-all">{scanRef(page)}</span>
            </div>
          </div>
        </div>
        <h3 className="mt-6 text-[13px] font-bold leading-[18px] tracking-[0.01em] text-base-content">
          {copy.tryHeading}
        </h3>
        <ol className="mt-3.5 space-y-3">
          {suggestions.map((suggestion, index) => (
            <li key={suggestion} className="flex items-start gap-3">
              <span
                className="flex size-[26px] shrink-0 items-center justify-center rounded-full border border-border bg-base-200 font-mono text-[11px] font-semibold leading-[14px] text-base-content"
                aria-hidden="true"
              >
                {index + 1}
              </span>
              <p className="min-w-0 flex-1 text-[15px] font-bold leading-5 text-base-content">
                {suggestion}
              </p>
            </li>
          ))}
        </ol>
        <div className="mt-7 flex flex-wrap items-center gap-2.5">
          <form action={formAction} method="post" data-rescan-form="">
            <input type="hidden" name="scan[url]" value={page.domain} />
            <input type="hidden" name="rescan" value="1" />
            <Button
              type="submit"
              variant="primary"
              icon="ph-arrow-clockwise-bold"
              className="min-h-11"
            >
              {m.web_try_again_79dded10()}
            </Button>
          </form>
          <Button href={`/${locale}/`} variant="outline" className="min-h-11">
            {copy.scanAnotherSite}
          </Button>
        </div>
        <div className="mt-4">
          <TextLink
            href={`/${locale}/scanner-identity`}
            variant="muted"
            size="sm"
            icon="ph-info"
            className="text-[13px] leading-[18px] underline underline-offset-[3px]"
            data-scanner-identity-link=""
          >
            {copy.scannerIdentityHint}
          </TextLink>
        </div>
      </section>
      <section
        className="rounded-[20px] border border-border bg-base-200 px-5 py-6 sm:px-7"
        data-failed-explainer=""
      >
        <h2 className="font-display text-lg font-extrabold leading-[120%] tracking-[-0.01em] text-base-content">
          {copy.failedNotBlockedHeading}
        </h2>
        <div className="mt-4 grid gap-5 sm:grid-cols-2 sm:gap-0">
          <div className="flex flex-col items-start sm:pr-5">
            <span className="inline-flex items-center rounded-full bg-score-low-tint px-2.5 py-1 font-mono text-[10px] font-semibold uppercase leading-[13px] tracking-[0.06em] text-score-low-text">
              {copy.failedBadge}
            </span>
            <h3 className="mt-3 text-[15px] font-bold leading-5 text-base-content">
              {copy.failedTitle}
            </h3>
            <p className="mt-1 text-[13px] leading-[150%] text-muted">{copy.failedBody}</p>
            <p className="mt-3 font-mono text-[11px] font-medium leading-[14px] tracking-[0.04em] text-base-content">
              {copy.failedAction}
            </p>
          </div>
          <div className="flex flex-col items-start border-t border-border pt-5 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
            <span className="inline-flex items-center rounded-full bg-base-300 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase leading-[13px] tracking-[0.06em] text-muted">
              {copy.notMeasurableBadge}
            </span>
            <h3 className="mt-3 text-[15px] font-bold leading-5 text-base-content">
              {copy.notMeasurableTitle}
            </h3>
            <p className="mt-1 text-[13px] leading-[150%] text-muted">{copy.notMeasurableBody}</p>
            <p className="mt-3 font-mono text-[11px] font-medium leading-[14px] tracking-[0.04em] text-base-content">
              {copy.notMeasurableAction}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};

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
}: {
  readonly locale: string;
  readonly value: string;
  readonly error: string;
}): ReactElement => (
  <Hero size="lg" editorial title={m.default_scan_a_website_1240d944()}>
    <div className="max-w-2xl mx-auto w-full" data-scan-form-error="">
      <ScanForm
        action={`/${locale}/scan`}
        method="post"
        name="scan[url]"
        placeholder={m.default_enter_website_url_ef09c32b()}
        buttonText={m.web_scan_now_1d74dd36()}
        value={value}
        error={error}
        toolName={null}
      />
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
