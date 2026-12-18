import { FaviconTile } from "@isagentready/ui/atoms/favicon-tile";
import { m } from "@isagentready/i18n";
import type { CompareResult, SideResult } from "@isagentready/rankings-page/compare-model";
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";
import { compareScoreSummary } from "../compare-summary.ts";
import { groupTitles, outcomeReason } from "../ranking-outcomes.ts";
import { RichText, slot } from "../rich-text.tsx";
import { cx } from "../scan/cx.ts";
import { StateCard } from "../state-card.tsx";
import { isHeadline, type Outcome, points, reportPath, scoreLead } from "./outcome.ts";
import { FOCUS } from "./parts.tsx";
import { scanDaysText } from "./scan-days.ts";

// ── The verdict of two comparable scores ────────────────────────────────

const methodologyOf = (view: CompareResult): string => view.methodologyVersion ?? "legacy";

const winText = (
  view: CompareResult,
  winner: SideResult,
  loser: SideResult,
  scans: string,
): string => {
  const message = isHeadline(view)
    ? m.web_winner_scored_winner_score_100_and_ee986ca3
    : m.default_winner_measured_winner_score_100_stable_a9ba5ea3;
  return message({
    winner: winner.domain,
    winner_score: String(points(winner)),
    loser: loser.domain,
    loser_score: String(points(loser)),
    methodology: methodologyOf(view),
    diff: String(points(winner) - points(loser)),
    scans,
  });
};

const tieText = (view: CompareResult, scans: string): string => {
  const message = isHeadline(view)
    ? m.web_both_websites_scored_score_100_under_8776e7c8
    : m.default_both_websites_measured_score_100_stable_a7c15530;
  return message({ score: String(points(view.a)), methodology: methodologyOf(view), scans });
};

const verdictTexts: Readonly<Record<Outcome, (view: CompareResult, scans: string) => string>> = {
  a: (view, scans) => winText(view, view.a, view.b, scans),
  b: (view, scans) => winText(view, view.b, view.a, scans),
  tie: tieText,
  none: compareScoreSummary,
};

const Headline = ({ view }: { readonly view: CompareResult }): ReactElement => {
  const lead = scoreLead(view);
  return lead === "a" || lead === "b" ? (
    <RichText
      text={m.web_domain_leads_by_difference_f007d934({
        domain: view[lead].domain,
        difference: slot("difference"),
      })}
      nodes={{
        difference: (
          <span className="whitespace-nowrap text-primary">
            {m.web_count_pt_de7c48bb({ count: Math.abs(points(view.a) - points(view.b)) })}
          </span>
        ),
      }}
    />
  ) : (
    <>{m.default_it_s_a_tie_abecd39c()}</>
  );
};

const SideScore = ({
  side,
  id,
  leads,
}: {
  readonly side: SideResult;
  readonly id: string;
  readonly leads: boolean;
}): ReactElement => (
  <div id={id} className="flex min-w-0 flex-col-reverse items-center gap-2">
    <dt
      className="max-w-full truncate font-mono text-[10px] font-medium uppercase leading-3 tracking-[0.08em] text-muted lg:max-w-[180px]"
      title={side.domain}
    >
      {side.domain}
    </dt>
    <dd
      className={cx(
        "font-display text-[64px] font-extrabold leading-[0.9] tracking-[-0.04em]",
        leads && "text-primary",
      )}
    >
      {points(side)}
    </dd>
  </div>
);

const Verdict = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: CompareResult;
}): ReactElement => {
  const lead = scoreLead(view);
  return (
    <div
      id="compare-overview"
      data-theme="dark"
      className="flex flex-col gap-8 rounded-[28px] bg-ink px-6 py-8 text-ink-content [background-image:radial-gradient(circle_farthest-corner_at_100%_0%_in_oklab,#2dd4a82e_0%,#00000000_44%)] lg:flex-row lg:items-center lg:gap-10 lg:px-10 lg:py-9"
    >
      <div id="compare-verdict" className="min-w-0 grow">
        <h2 className="font-display text-[38px] font-extrabold leading-[0.96] tracking-[-0.04em] [overflow-wrap:anywhere] hyphens-none sm:text-[48px] lg:mt-[18px] lg:text-[60px]">
          <Headline view={view} />
        </h2>
        <p className="mt-[14px] max-w-[620px] text-base leading-[1.55] text-muted [overflow-wrap:anywhere]">
          {verdictTexts[lead](view, scanDaysText(view.a, view.b, locale) ?? "")}
        </p>
      </div>
      <dl
        id="compare-scores"
        className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-[22px] lg:grid-cols-[auto_auto_auto]"
      >
        <SideScore side={view.a} id="compare-score-a" leads={lead === "a"} />
        <div className="text-lg font-medium lowercase leading-[22px] text-muted" aria-hidden="true">
          {m.default_vs_67545be4()}
        </div>
        <SideScore side={view.b} id="compare-score-b" leads={lead === "b"} />
      </dl>
    </div>
  );
};

// ── A comparison without a verdict ──────────────────────────────────────

type Reason = NonNullable<CompareResult["reason"]>;

const withheld: Readonly<
  Record<Reason, { readonly title: () => string; readonly text: (view: CompareResult) => string }>
> = {
  methodology_changed: {
    title: m.default_scans_are_not_directly_comparable_f5f680ba,
    text: (view) =>
      m.default_these_scans_use_different_methodology_versions_bb3161ec({
        version_a: view.a.methodologyVersion ?? "",
        version_b: view.b.methodologyVersion ?? "",
      }),
  },
  methodology_unavailable: {
    title: m.default_scans_are_not_directly_comparable_f5f680ba,
    text: m.default_at_least_one_scan_s_methodology_99e3fa7b,
  },
  evidence_unavailable: {
    title: m.default_comparison_withheld_2a9b43f9,
    text: m.default_detailed_evidence_is_incomplete_for_at_9bb601df,
  },
  score_unavailable: {
    title: m.default_score_unavailable_ec5089d1,
    text: (view) =>
      view.a.outcome !== undefined || view.b.outcome !== undefined
        ? m.web_a_comparison_requires_two_scores_from_be211238()
        : m.default_measured_stable_core_coverage_is_unavailable_aefafdde(),
  },
};

const sideOutcomes: Readonly<
  Record<NonNullable<SideResult["outcome"]>, (side: SideResult) => string>
> = {
  not_measurable: groupTitles["not-measurable"],
  incomplete: m.web_incomplete_scan_dc63e558,
  scored: (side) => `${side.grade ?? ""} ${points(side)}/100`,
};

const outcomeText = (side: SideResult): string => {
  if (side.outcome !== undefined) return sideOutcomes[side.outcome](side);
  return side.score === null ? m.default_score_unavailable_ec5089d1() : sideOutcomes.scored(side);
};

const outcomeNote = (side: SideResult): string | null => {
  if (side.outcome !== undefined) return outcomeReason(side.outcomeReason ?? null);
  return side.methodologyVersion === null
    ? null
    : `${groupTitles.historical()} (${side.methodologyVersion})`;
};

/** What the scan of one side gave, with the link to its report. */
const SideOutcome = ({
  locale,
  side,
}: {
  readonly locale: string;
  readonly side: SideResult;
}): ReactElement => {
  const note = outcomeNote(side);
  return (
    <li className="flex min-w-0 flex-col gap-[14px] rounded-[20px] border border-border bg-base-200 px-6 py-5">
      <div className="flex min-w-0 items-center gap-2">
        <FaviconTile domain={side.domain} size="xs" />
        <span
          className="min-w-0 grow truncate text-sm font-semibold leading-[18px] text-base-content"
          title={side.domain}
        >
          {side.domain}
        </span>
        <Link
          href={reportPath(locale, side)}
          className={cx(
            "relative shrink-0 rounded text-xs font-semibold leading-4 text-primary underline underline-offset-[3px] after:absolute after:-inset-x-2 after:-inset-y-3.5",
            FOCUS,
          )}
        >
          {m.default_full_report_b82613e0()}
        </Link>
      </div>
      <div>
        <p className="text-base font-bold leading-[22px] text-base-content">{outcomeText(side)}</p>
        {note !== null && <p className="mt-1 text-[13px] leading-[19px] text-muted">{note}</p>}
      </div>
    </li>
  );
};

const Withheld = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: CompareResult;
}): ReactElement => {
  const { title, text } = withheld[view.reason ?? "score_unavailable"];
  return (
    <div id="compare-overview" className="flex flex-col gap-4">
      <StateCard size="small" title={title()} description={text(view)} />
      <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <SideOutcome locale={locale} side={view.a} />
        <SideOutcome locale={locale} side={view.b} />
      </ul>
    </div>
  );
};

/** The verdict of a pair, or the reason why the page gives no verdict. */
export const Overview = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: CompareResult;
}): ReactElement =>
  view.comparable ? (
    <Verdict locale={locale} view={view} />
  ) : (
    <Withheld locale={locale} view={view} />
  );

/** The sites behind bot protection: their scores describe what an agent can reach. */
export const BotProtection = ({ view }: { readonly view: CompareResult }): ReactElement => (
  <>
    {(
      [
        ["a", view.a],
        ["b", view.b],
      ] as const
    ).map(([key, side]) =>
      side.waf === null ? null : (
        <StateCard
          key={key}
          id={`compare-waf-notice-${key}`}
          size="small"
          tone="mid"
          title={
            side.score === null
              ? m.default_no_measured_score_to_compare_7a44fa94()
              : m.web_bot_protection_56c7ef5b()
          }
          description={m.default_domain_uses_provider_bot_protection_scores_f6d6e9d0({
            domain: side.domain,
            provider: side.waf,
          })}
        />
      ),
    )}
  </>
);
