/**
 * The summary of a 4.0 report without a score: where the scan stopped, what the owner can do, the
 * raw facts of the access gate and the robots.txt groups of the AI crawlers.
 */
import { m } from "@isagentready/i18n";
import type { ScanPage } from "@isagentready/scan-page/model";
import { BotProtectionNote } from "@isagentready/ui/features/bot-protection-note";
import { JourneyStrip, type JourneyStep } from "@isagentready/ui/features/journey-strip";
import { RobotsGroupCard } from "@isagentready/ui/features/robots-group-card";
import type { ReactElement, ReactNode } from "react";
import { currentIdentity } from "../scanner-identity.ts";
import { cx } from "./cx.ts";
import { internalDetailHref } from "./paths.ts";
import {
  gateFailure,
  reasonText,
  statusLabel,
  stepDesign,
  type JourneyStepId,
  type PageCategory,
  type PageReport,
} from "./report-copy.ts";
import {
  categoryPoints,
  passedJourney,
  pointsText,
  scanMoment,
  sectionHeading,
  sectionNote,
} from "./report-figures.ts";
import { outlinePill, pillButton } from "./report-header.tsx";
import { RescanForm, type RescanTarget } from "./rescan-form.tsx";
import type { Headline } from "./score-card.tsx";

type RobotsPolicy = NonNullable<PageReport["access_gate"]["robots_policy"]>;
type RobotsGroup = RobotsPolicy["groups"][number];

const notReachedText: Readonly<Record<JourneyStepId, () => string>> = {
  find: m.web_discovery_files_got_no_score_65ce7207,
  read: m.web_no_page_content_reached_our_parser_afa64e51,
  act: m.web_forms_and_interfaces_were_not_tested_8d21c126,
};

/** The steps of a scan that the access gate stopped. */
const stoppedSteps = (report: PageReport): ReadonlyArray<JourneyStep> => [
  {
    id: "gate",
    label: m.web_get_in_87af006c(),
    detail: report.access_gate.checkpoint?.details,
    state: { kind: "failed", label: m.web_failed_312c054e() },
  },
  ...report.journey.map((step): JourneyStep => ({
    id: step.step,
    label: stepDesign[step.step].label(),
    detail: notReachedText[step.step](),
    state: { kind: "not_reached", label: m.web_not_reached_39cbf6f6() },
  })),
];

/** A step of a scan that read the site but could not measure enough for a score. */
const incompleteStep = (
  categories: ReadonlyArray<PageCategory>,
): Pick<JourneyStep, "detail" | "state"> => {
  const missing = categories.find((category) => category.state === "unavailable");
  const points = categories.flatMap((category) => categoryPoints(category) ?? []);
  const [first] = points;
  const label = missing === undefined ? m.default_n_a_2a62c25b() : m.default_unavailable_71d96937();
  return {
    detail: reasonText(missing?.unavailable_reason ?? null),
    state:
      missing === undefined && first !== undefined && points.length === 1
        ? { kind: "scored", points: pointsText(first) }
        : { kind: "unscored", label },
  };
};

const chip =
  "inline-flex items-center rounded-full border px-[11px] py-[5px] font-mono text-[11px] font-semibold uppercase leading-[14px] tracking-[0.08em]";

/** The outcome in place of the score, with the reason. */
export const Outcome = ({
  label,
  blocked,
  note = m.web_no_score_no_grade_5b90010a(),
  children,
}: {
  /** The outcome, for example "Not measurable". */
  readonly label: string;
  /** The access gate stopped the scan. */
  readonly blocked: boolean;
  /** The text below the question mark. */
  readonly note?: string | undefined;
  /** The reason. */
  readonly children: ReactNode;
}): ReactElement => (
  <div className="flex flex-col gap-8 lg:flex-row lg:items-center lg:gap-10">
    <div className="flex min-w-0 flex-1 flex-col">
      {blocked && (
        <p className="flex flex-wrap items-center gap-2">
          <span className={cx(chip, "border-[var(--field-border)] bg-base-300 text-base-content")}>
            {label}
          </span>
          <span
            className={cx(chip, "border-score-low-text bg-score-low-text text-primary-content")}
          >
            {m.web_access_gate_failed_f45328e9()}
          </span>
        </p>
      )}
      <p
        data-result-outcome=""
        className="mt-4 font-display text-[44px] font-extrabold leading-[95%] tracking-[-0.04em] text-balance text-base-content sm:text-[72px] lg:mt-6 lg:text-[96px] lg:leading-[92%] lg:tracking-[-0.045em]"
      >
        {label}
      </p>
      <p className="mt-5 max-w-[660px] text-base leading-[155%] text-muted sm:text-[19px]">
        {children}
      </p>
    </div>
    <div className="flex shrink-0 items-center gap-3.5 lg:flex-col">
      <span
        className="flex size-20 items-center justify-center rounded-full border-4 border-base-content bg-base-200 font-display text-[44px] font-extrabold leading-none tracking-[-0.02em] text-base-content lg:size-[168px] lg:text-[92px]"
        aria-hidden="true"
      >
        ?
      </span>
      <p className="text-[13px] leading-[18px] text-muted">{note}</p>
    </div>
  </div>
);

/** The bot protection that the scanner detected, named by the evidence of the scan. */
const BotProtection = ({
  report,
  domain,
}: {
  readonly report: PageReport;
  readonly domain: string;
}): ReactElement | null => {
  const protection = report.bot_protection;
  if (protection === null) return null;
  const { provider } = protection;
  return (
    <BotProtectionNote
      title={
        provider === null
          ? m.web_bot_protection_answered_for_domain_ee14c412({ domain })
          : m.web_provider_answered_for_domain_9f23f658({ provider, domain })
      }
      kind={gateFailure(report.outcome.reason)}
      text={
        provider === null
          ? m.web_this_site_uses_bot_protection_it_87e0d3ea()
          : m.web_this_site_uses_provider_bot_protection_92d60722({ provider })
      }
      source={m.web_the_scanner_detected_it_from_the_3a63d8b1()}
    />
  );
};

const identityRows: ReadonlyArray<{ readonly label: () => string; readonly value: () => string }> =
  [
    { label: m.web_user_agent_050f6e51, value: () => currentIdentity.scannerUserAgent },
    { label: () => "JA4", value: () => currentIdentity.ja4 },
    { label: m.web_ip_addresses_d745dfde, value: m.web_not_fixed_an_ip_allowlist_does_0f917bfa },
  ];

/** What the owner of the site can do: let agents in, then rescan. */
export const Remedy = ({
  title = m.web_let_agents_in_then_rescan_eac1fbfe(),
  identity = true,
  message,
  rescan,
  locale,
}: {
  readonly title?: string | undefined;
  /** Shows how to allow the scanner. A page that does not exist needs no allowlist. */
  readonly identity?: boolean | undefined;
  readonly message: string | undefined;
  readonly rescan: RescanTarget | null;
  readonly locale: string;
}): ReactElement => (
  <div
    data-remedy=""
    className="flex flex-col rounded-[20px] border border-score-low/50 bg-score-low-tint p-5 sm:px-[26px] sm:py-6"
  >
    <div className="flex items-center gap-3.5">
      <span
        className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-score-low-text text-primary-content"
        aria-hidden="true"
      >
        <span className="ph-warning-bold size-5" />
      </span>
      <h3 className="font-display text-[22px] font-extrabold leading-[110%] tracking-[-0.015em] text-base-content">
        {title}
      </h3>
    </div>
    <p className="mt-3.5 text-[15px] leading-[155%] text-base-content">{message}</p>
    {identity && (
      <dl className="mt-4 flex flex-col">
        {identityRows.map((row) => (
          <div
            key={row.label()}
            className="flex flex-col gap-1 border-t border-score-low/25 py-2 sm:flex-row sm:items-center sm:gap-0"
          >
            <dt className="w-[110px] shrink-0 font-mono text-[10px] font-semibold uppercase leading-3 tracking-[0.06em] text-score-low-text">
              {row.label()}
            </dt>
            <dd className="min-w-0 font-mono text-xs leading-4 break-words text-base-content">
              {row.value()}
            </dd>
          </div>
        ))}
      </dl>
    )}
    <div className="mt-[18px] flex flex-wrap items-center gap-2.5">
      {rescan !== null && (
        <RescanForm target={rescan}>
          <button
            type="submit"
            className={cx(
              pillButton,
              "border-score-low-text bg-score-low-text text-primary-content hover:brightness-110",
            )}
          >
            <span className="ph-arrow-clockwise-bold size-[15px] shrink-0" aria-hidden="true" />
            {m.default_rescan_d0e12027()}
          </button>
        </RescanForm>
      )}
      {identity && (
        <a
          href={`/${locale}/scanner-identity`}
          className={outlinePill}
          data-scanner-identity-link=""
        >
          {m.web_what_to_allowlist_1f48d0d7()}
          <span className="ph-arrow-right-bold size-[15px] shrink-0" aria-hidden="true" />
        </a>
      )}
    </div>
  </div>
);

const httpPhrases: Readonly<Record<number, string>> = {
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

const directiveTexts: Readonly<Record<string, () => string>> = {
  pass: m.web_allows_ai_crawlers_ca98e0c6,
  partial: m.web_restricts_some_ai_crawlers_ebfb8037,
  fail: m.web_blocks_ai_crawlers_09ed218e,
};

/** What robots.txt tells the AI crawlers, in a few words. */
const policyText = (policy: RobotsPolicy): string => {
  const directives = directiveTexts[policy.ai_crawler_directives ?? ""];
  if (directives !== undefined) return directives();
  return policy.robots_txt === null
    ? m.web_no_observation_7676dda2()
    : statusLabel[policy.robots_txt]();
};

type Fact = { readonly id: string; readonly label: string; readonly value: string };

/** The access gate of a site report or of a page report, and when the scan ended. */
type GateReport = {
  readonly gate: Pick<PageReport["access_gate"], "checkpoint" | "blocker" | "robots_policy">;
  readonly reason: PageReport["outcome"]["reason"];
  readonly completedAt: string | null;
  /** The name of the page that the gate read, for example "Homepage". */
  readonly pageLabel: string;
};

/** The facts of the access gate that the report holds. */
const gateFacts = (report: GateReport): ReadonlyArray<Fact> => {
  const { blocker, robots_policy: policy } = report.gate;
  const status = blocker?.http_status ?? null;
  const moment = scanMoment(report.completedAt);
  return [
    ...(status === null
      ? []
      : [
          {
            id: "http_status",
            label: m.web_http_status_5b0c60db(),
            value: [String(status), httpPhrases[status]].filter(Boolean).join(" "),
          },
        ]),
    ...(blocker === null
      ? []
      : [
          {
            id: "page",
            label: report.pageLabel,
            value: gateFailure(report.reason),
          },
        ]),
    ...(policy === null ? [] : [{ id: "robots", label: "robots.txt", value: policyText(policy) }]),
    { id: "user_agent", label: m.web_user_agent_050f6e51(), value: "IsAgentReady/1.0" },
    ...(moment === null
      ? []
      : [
          {
            id: "scanned",
            label: m.web_scanned_510fbf45(),
            value: `${moment.day}, ${moment.time}`,
          },
        ]),
  ];
};

export const GateFacts = ({
  report,
  locale,
  className,
}: {
  readonly report: GateReport;
  readonly locale: string;
  readonly className?: string | undefined;
}): ReactElement => {
  const { checkpoint: gate, robots_policy: policy } = report.gate;
  const groups = policy?.groups ?? [];
  return (
    <div
      data-robots-summary=""
      className={cx(
        "flex min-w-0 flex-col rounded-[20px] border border-border bg-base-200 p-5 sm:px-[26px] sm:py-6",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[15px] font-semibold leading-5 text-base-content">
          {m.web_gate_facts_3ea0a30b()}
        </h3>
        <span className="text-[13px] leading-[18px] text-muted">
          {m.web_raw_and_unscored_f218c533()}
        </span>
      </div>
      <dl className="mt-3.5 flex flex-col">
        {gateFacts(report).map((fact) => (
          <div key={fact.id} className="flex items-center border-t border-border py-3">
            <dt className="w-[116px] shrink-0 font-mono text-[10px] font-medium uppercase leading-3 tracking-[0.08em] text-muted">
              {fact.label}
            </dt>
            <dd className="min-w-0 text-sm font-semibold leading-[18px] break-words text-base-content first-letter:uppercase">
              {fact.value}
            </dd>
          </div>
        ))}
      </dl>
      {groups.length > 0 && (
        <p className="mt-3.5 flex items-start gap-2 text-[13px] leading-[150%] text-muted">
          <span className="ph-info-bold mt-[3px] size-3.5 shrink-0" aria-hidden="true" />
          {m.web_robots_txt_was_readable_so_we_7746fa88()}
        </p>
      )}
      {gate !== null && (
        <a
          href={internalDetailHref(gate.detail_url, locale)}
          className="mt-3.5 inline-flex items-center gap-1 self-start text-[13px] font-semibold leading-4 text-primary hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
        >
          {m.web_about_this_check_86996ad4()}
          <span className="ph-arrow-right-bold size-3.5 shrink-0" aria-hidden="true" />
        </a>
      )}
    </div>
  );
};

/** The name of a robots.txt group and who follows it. */
const groupTitle = (group: RobotsGroup): { readonly title: string; readonly subtitle: string } => {
  const count = group.agents.length;
  if (group.user_agent === null) {
    return {
      title: m.web_no_group_60a7e48b(),
      subtitle: m.web_count_ai_crawler_df6a46e1({ count }),
    };
  }
  return group.user_agent === "*"
    ? {
        title: m.web_wildcard_group_eb82e09a(),
        subtitle: m.web_user_agent_count_ai_crawler_478f8494({ count }),
      }
    : {
        title: group.user_agent,
        subtitle: m.web_own_group_count_ai_crawler_c300cd72({ count }),
      };
};

/** The robots.txt groups that the AI crawlers follow, as the site wrote them. */
export const RobotsGroups = ({
  policy,
  challenged,
  locale,
}: {
  readonly policy: RobotsPolicy;
  readonly challenged: boolean;
  readonly locale: string;
}): ReactElement | null =>
  policy.groups.length === 0 && !policy.truncated ? null : (
    <section data-robots-groups="" className="mt-16 flex flex-col gap-5 lg:mt-[88px]">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
        <h2 className={cx(sectionHeading, "max-w-[720px]")}>
          {challenged && policy.ai_crawler_directives === "pass"
            ? m.web_your_robots_txt_says_yes_the_390787bb()
            : m.web_what_your_robots_txt_tells_ai_e7a7fdc0()}
        </h2>
        <p className={cx(sectionNote, "lg:w-[360px] lg:shrink-0")}>
          {m.web_the_access_gate_stopped_our_scanner_fdd4ca26()}
        </p>
      </div>
      <div
        className={cx(
          "grid items-start gap-4 md:grid-cols-2",
          policy.groups.length > 2 && "lg:grid-cols-3",
        )}
      >
        {policy.groups.map((group) => (
          <RobotsGroupCard
            key={group.user_agent ?? ""}
            {...groupTitle(group)}
            userAgent={group.user_agent}
            agents={m.web_ai_crawlers_agents_5493cdcd({ agents: group.agents.join(", ") })}
            directives={group.directives}
            ruleCount={m.web_count_rule_df7ef771({ count: group.directives.length })}
            noGroup={m.web_no_robots_txt_group_applies_to_f8bd76b8()}
            truncated={group.truncated ? m.web_the_group_has_more_rules_than_f64b0668() : null}
          />
        ))}
      </div>
      <p className="flex flex-wrap items-center gap-2 text-[13px] leading-[18px] text-muted">
        <span className="ph-info-bold size-3.5 shrink-0" aria-hidden="true" />
        <span className="font-medium">
          {policy.truncated && `${m.web_the_scanner_could_not_read_every_0422c19b()} `}
          {m.web_the_robots_txt_tester_shows_the_1a06bca6()}
        </span>
        <a
          href={`/${locale}/tools/robots-txt-tester`}
          className="inline-flex items-center gap-1 font-semibold leading-4 text-primary hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
        >
          {m.web_open_robots_txt_tester_e9fa6b61()}
          <span className="ph-arrow-right-bold size-3.5 shrink-0" aria-hidden="true" />
        </a>
      </p>
    </section>
  );

/** The summary of a report without a score. */
export const UnscoredSummary = ({
  report,
  headline,
  page,
  rescan,
  locale,
}: {
  readonly report: PageReport;
  readonly headline: Headline;
  readonly page: ScanPage;
  readonly rescan: RescanTarget | null;
  readonly locale: string;
}): ReactElement => {
  const blocked = report.outcome.status === "not_measurable";
  const policy = report.access_gate.robots_policy;
  const reason = report.access_gate.blocker?.message.text ?? reasonText(report.outcome.reason);
  return (
    <>
      <Outcome label={headline.missing} blocked={blocked}>
        {reason !== null && `${reason} `}
        {blocked && m.web_we_could_not_get_a_fair_68cc1752()}
      </Outcome>
      <div className="mt-12 flex flex-col gap-3.5">
        <h3 className="text-[15px] font-semibold leading-5 text-base-content">
          {blocked ? m.web_the_scan_stopped_at_the_gate_702b3d2b() : m.web_agent_journey_1d096d1c()}
        </h3>
        <JourneyStrip
          label={m.web_agent_journey_1d096d1c()}
          steps={blocked ? stoppedSteps(report) : passedJourney(report, incompleteStep)}
        />
      </div>
      <div
        className={cx(
          "mt-10 grid grid-cols-1 gap-4",
          blocked && "lg:grid-cols-[minmax(0,1fr)_380px]",
        )}
      >
        {blocked && (
          <div className="flex min-w-0 flex-col gap-4">
            <BotProtection report={report} domain={page.domain} />
            <Remedy
              message={report.access_gate.remedy?.message.text}
              rescan={rescan}
              locale={locale}
            />
          </div>
        )}
        <GateFacts
          report={{
            gate: report.access_gate,
            reason: report.outcome.reason,
            completedAt: page.scan.completed_at,
            pageLabel: m.web_homepage_90372b2b(),
          }}
          locale={locale}
        />
      </div>
      {policy !== null && (
        <RobotsGroups
          policy={policy}
          challenged={report.outcome.reason === "access_challenge"}
          locale={locale}
        />
      )}
    </>
  );
};
