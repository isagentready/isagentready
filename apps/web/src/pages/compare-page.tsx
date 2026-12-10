/**
 * The compare page: `/:locale/compare`, `/:locale/compare/:a` and
 * `/:locale/compare/:a/:b`. A port of `CompareLive` and its template.
 *
 * The server renders each state as complete HTML: the form (a GET form), the
 * status of the scans (a POST form starts the missing scans; the page loads
 * again every 5 seconds while a scan runs) and the comparison. The swap is a
 * link, and the checkpoints of a category open in a `<details>` element, so
 * the page works without JavaScript. The radar chart and the gauges draw
 * with JavaScript; the verdict gives their numbers as text.
 *
 * Text from scanned sites (domains, details, provider names) is data; React
 * renders it as text.
 */
import { rankingBand } from "./ranking-colors.ts";
import { CompositionTable, type StepCategory } from "./scan/composition.tsx";
import { latestPath, snapshotPath } from "./scan/paths.ts";
import { compareScoreSummary } from "./compare-summary.ts";
import { groupTitles, outcomeReason } from "./ranking-outcomes.ts";
import { m } from "@isagentready/i18n";
import type {
  CompareView,
  CategoryPair,
  CheckpointPair,
  CheckpointSide,
  ComparePending,
  CompareResult,
  CompareSelect,
  ProfileState,
  SideResult,
  SideStatus,
} from "@isagentready/rankings-page/compare-model";
import { Badge } from "@isagentready/ui/atoms/badge";
import { Callout } from "@isagentready/ui/atoms/callout";
import { CompanyBadge } from "@isagentready/ui/atoms/company-badge";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { Eyebrow } from "@isagentready/ui/atoms/eyebrow";
import { IconButton } from "@isagentready/ui/atoms/icon-button";
import { TabPanel, Tabs } from "@isagentready/ui/atoms/tabs";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { VsBadge } from "@isagentready/ui/atoms/vs-badge";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { Card } from "@isagentready/ui/cards/card";
import { ComparisonRadarChart, SegmentedGauge } from "@isagentready/ui/charts";
import { Button } from "@isagentready/ui/core/button";
import { CheckpointChips } from "@isagentready/ui/features/checkpoint-chips";
import { Hero } from "@isagentready/ui/features/hero";
import { ResultDisclosure } from "@isagentready/ui/features/result-disclosure";
import { StageStrip } from "@isagentready/ui/features/stage-strip";
import { UrlInput } from "@isagentready/ui/forms/url-input";
import { categoryIcon, scoreBand, scoreColor, type ScoreBand } from "@isagentready/ui/helpers";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState, type ReactElement } from "react";
import type { CompareLoad, StartNotice } from "../server/compare-request.ts";
import type { PageContext } from "../shell/context.ts";
import { PageFooter } from "../shell/page-layout.tsx";

const comparePath = (locale: string, a: string, b: string): string =>
  `/${locale}/compare/${encodeURIComponent(a)}/${encodeURIComponent(b)}`;

/**
 * The heading font draws narrow word spaces, so the headings of this page add word spacing.
 * Remove it when the heading font changes (work item 6 of the UI plan).
 */
const headingWordSpacing = "[word-spacing:0.25em]";

/** The title of a pair: "a vs b". A long domain wraps at any point, without a hyphen. */
const pairTitleClass = `${headingWordSpacing} break-words [overflow-wrap:anywhere] hyphens-none`;

// ── Form ────────────────────────────────────────────────────────────────

const CompareForm = ({
  context,
  view,
}: {
  readonly context: PageContext;
  readonly view: CompareSelect;
}): ReactElement => {
  const { locale } = context;
  return (
    <>
      <section className="content-product px-4 sm:px-6 py-12 sm:py-20">
        <Hero
          size="lg"
          editorial
          title={m.default_compare_measured_web_signals_86132bad()}
          subtitle={m.web_compare_scores_categories_and_profiles_for_15489753()}
        >
          <div className="w-full mt-2">
            <form id="compare-form" method="get" action={`/${locale}/compare`} noValidate>
              <div className="relative">
                <div className="hidden md:flex absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20">
                  <VsBadge />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-16">
                  <Card size="lg" surface="default">
                    <Eyebrow
                      as="label"
                      htmlFor="compare-domain-a"
                      className="block mb-2.5 text-left"
                    >
                      {m.default_website_a_206532f3()}
                    </Eyebrow>
                    <UrlInput
                      id="compare-domain-a"
                      name="domain_a"
                      value={view.domainA}
                      placeholder={m.default_e_g_apple_com_55fb8f42()}
                      size="lg"
                      error={view.errorA ?? undefined}
                      maxLength={2048}
                      required
                    />
                  </Card>
                  <div className="md:hidden flex justify-center -my-1 relative z-20">
                    <VsBadge size="sm" />
                  </div>
                  <Card size="lg" surface="default">
                    <Eyebrow
                      as="label"
                      htmlFor="compare-domain-b"
                      className="block mb-2.5 text-left"
                    >
                      {m.default_website_b_21653486()}
                    </Eyebrow>
                    <UrlInput
                      id="compare-domain-b"
                      name="domain_b"
                      value={view.domainB}
                      placeholder={m.default_e_g_google_com_563a80f3()}
                      size="lg"
                      error={view.errorB ?? undefined}
                      maxLength={2048}
                      required
                    />
                  </Card>
                </div>
              </div>
              <div className="mt-8 flex justify-center">
                <Button
                  type="submit"
                  variant="primary"
                  icon="ph-arrows-left-right-bold"
                  size="lg"
                  className="animate-cta-glow"
                >
                  {m.default_compare_d78c5032()}
                </Button>
              </div>
            </form>
          </div>
        </Hero>
        <p
          id="compare-stages"
          className="mx-auto max-w-2xl text-center text-sm text-base-content/70"
        >
          {m.default_we_compare_how_well_agents_can_57d518f9()}{" "}
          <TextLink href={`/${locale}/methodology`} variant="primary">
            {m.default_read_the_methodology_29720e1f()}
          </TextLink>
        </p>
      </section>
      <PageFooter context={context} />
    </>
  );
};

// ── Scans that are not complete ─────────────────────────────────────────

/** The wait between two loads of the status of running scans. */
const RELOAD_MS = 5_000;

/**
 * While a scan waits or runs, the page loads the status again every 5 seconds. With JavaScript,
 * the router loads the view in place, so the focus and the reading position stay. Without
 * JavaScript, a refresh in `<noscript>` loads the page again.
 */
const useReloadWhile = (active: boolean): void => {
  const router = useRouter();
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const timer = setInterval(() => void router.invalidate(), RELOAD_MS);
    return () => clearInterval(timer);
  }, [active, router]);
};

/** A scan of this side runs or waits: the page loads again. */
const isActive = (view: ComparePending): boolean =>
  [view.a.status, view.b.status].some((status) => status === "pending" || status === "running");

const canStart = (view: ComparePending): boolean =>
  [view.a.status, view.b.status].some((status) => ["none", "failed", "canceled"].includes(status));

const pendingBadges: Readonly<
  Record<
    SideStatus,
    {
      readonly variant: "green" | "cyan" | "red" | "orange" | "subtle";
      readonly icon?: string;
      readonly label: () => string;
    }
  >
> = {
  completed: { variant: "green", icon: "ph-check-bold", label: m.default_done_d59943bf },
  running: {
    variant: "cyan",
    icon: "ph-spinner-gap animate-spin",
    label: m.default_scanning_1d948d5a,
  },
  pending: { variant: "subtle", icon: "ph-clock", label: m.default_waiting_to_start_a971186b },
  failed: { variant: "red", icon: "ph-warning-circle-bold", label: m.default_failed_312c054e },
  canceled: { variant: "orange", label: m.default_scan_canceled_8de1a53d },
  none: { variant: "subtle", label: m.web_not_scanned_yet_bcc80afa },
};

const PendingSide = ({ side }: { readonly side: ComparePending["a"] }): ReactElement => {
  const badge = pendingBadges[side.status];
  return (
    <Card size="lg" surface="default">
      <div className="flex flex-wrap items-center gap-3">
        <CompanyBadge
          url={`https://${side.domain}`}
          name={side.domain}
          size="md"
          aria-hidden="true"
        />
        <SiteName domain={side.domain} className="flex-1 font-display font-bold text-base" />
        <Badge variant={badge.variant} size="sm" icon={badge.icon} className="shrink-0">
          {badge.label()}
        </Badge>
      </div>
    </Card>
  );
};

const noticeText = (notice: StartNotice): string =>
  notice.kind === "failed"
    ? m.default_could_not_start_scan_e43eda7a()
    : m.default_you_ve_reached_the_scan_limit_e8994697({ count: notice.minutes });

const FailedScans = ({
  locale,
  failed,
}: {
  readonly locale: string;
  readonly failed: ReadonlyArray<ComparePending["a"]>;
}): ReactElement => (
  <div className="mt-6 text-center">
    <AlertCard
      editorial
      headingLevel="h2"
      icon="ph-warning-circle-fill"
      iconColor="coral"
      title={m.web_scan_failed_afb22a17()}
    >
      {failed.map((side) => (
        <p key={side.domain} className="text-sm text-current/80">
          {side.domain}: {m.default_failed_312c054e()}
        </p>
      ))}
    </AlertCard>
    <Button
      href={`/${locale}/compare`}
      variant="outline"
      icon="ph-arrows-left-right-bold"
      className="mt-4"
    >
      {m.web_try_again_79dded10()}
    </Button>
  </div>
);

/** The notice of a refused start and the form that starts the missing scans. */
const StartScans = ({
  locale,
  view,
  notice,
}: {
  readonly locale: string;
  readonly view: ComparePending;
  readonly notice: StartNotice | null;
}): ReactElement => (
  <>
    {notice !== null && (
      <div role="alert" className="mt-6">
        <AlertCard
          editorial
          headingLevel="h2"
          icon="ph-warning-bold"
          iconColor="warning"
          title={noticeText(notice)}
        />
      </div>
    )}
    <form
      method="post"
      action={comparePath(locale, view.a.domain, view.b.domain)}
      className="mt-8 flex justify-center"
    >
      <Button type="submit" variant="primary" icon="ph-play-bold">
        {m.web_start_the_scans_6b0e105c()}
      </Button>
    </form>
  </>
);

/** The note of the reload and the refresh of a page without JavaScript. */
const ReloadNote = (): ReactElement => (
  <>
    {/* A fixed tag without data from the request. React does not parse it. */}
    <noscript dangerouslySetInnerHTML={{ __html: '<meta http-equiv="refresh" content="5">' }} />
    <p className="mt-6 text-center text-xs text-base-content/65">
      {m.web_this_page_loads_again_every_5_aff3210e()}
    </p>
  </>
);

const pendingHero = (
  view: ComparePending,
  active: boolean,
  hasFailed: boolean,
): { readonly title: string; readonly subtitle: string } => {
  if (active) {
    return {
      title: m.default_scanning_e933f5c4(),
      subtitle: m.default_analyzing_both_websites_for_ai_agent_44d25131(),
    };
  }
  const pair = m.default_domain_a_vs_domain_b_40bd62d1({
    domain_a: view.a.domain,
    domain_b: view.b.domain,
  });
  return hasFailed
    ? { title: m.web_scan_failed_afb22a17(), subtitle: pair }
    : { title: pair, subtitle: m.web_compare_scores_categories_and_profiles_for_15489753() };
};

const ComparePendingView = ({
  context,
  view,
  notice,
}: {
  readonly context: PageContext;
  readonly view: ComparePending;
  readonly notice: StartNotice | null;
}): ReactElement => {
  const { locale } = context;
  const failed = [view.a, view.b].filter((side) => side.status === "failed");
  const active = isActive(view);
  const hero = pendingHero(view, active, failed.length > 0);
  useReloadWhile(active);
  return (
    <>
      <section className="content-product px-4 sm:px-6 py-10 sm:py-16">
        <div className="mb-6">
          <TextLink href={`/${locale}/compare`} variant="muted" size="sm" icon="ph-arrow-left">
            {m.default_compare_d78c5032()}
          </TextLink>
        </div>
        <div className="text-center">
          <DisplayHeading level="h1" size="md" editorial className={pairTitleClass}>
            {hero.title}
          </DisplayHeading>
          <p className="mt-3 mx-auto max-w-xl text-sm sm:text-base text-base-content/70 break-words [overflow-wrap:anywhere]">
            {hero.subtitle}
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-8" aria-live="polite">
          <PendingSide side={view.a} />
          <PendingSide side={view.b} />
        </div>
        {failed.length > 0 && <FailedScans locale={locale} failed={failed} />}
        {canStart(view) && <StartScans locale={locale} view={view} notice={notice} />}
        {active && <ReloadNote />}
      </section>
      <PageFooter context={context} />
    </>
  );
};

// ── Comparison ──────────────────────────────────────────────────────────

type Reason = NonNullable<CompareResult["reason"]>;

const noticeTitles: Readonly<Record<Reason, () => string>> = {
  score_unavailable: m.default_score_unavailable_ec5089d1,
  methodology_changed: m.default_profile_scores_are_not_directly_comparable_ae915c9e,
  methodology_unavailable: m.default_scans_are_not_directly_comparable_f5f680ba,
  evidence_unavailable: m.default_scans_are_not_directly_comparable_f5f680ba,
};

const noticeDescriptions: Readonly<Record<Reason, (view: CompareResult) => string>> = {
  methodology_changed: (view) =>
    m.default_these_scans_use_different_methodology_versions_bb3161ec({
      version_a: view.a.methodologyVersion ?? "",
      version_b: view.b.methodologyVersion ?? "",
    }),
  methodology_unavailable: () => m.default_at_least_one_scan_s_methodology_99e3fa7b(),
  evidence_unavailable: () => m.default_detailed_evidence_is_incomplete_for_at_9bb601df(),
  score_unavailable: (view) =>
    view.a.outcome || view.b.outcome
      ? m.web_a_comparison_requires_two_scores_from_be211238()
      : m.default_measured_stable_core_coverage_is_unavailable_aefafdde(),
};

const noticeTitle = (reason: CompareResult["reason"]): string =>
  noticeTitles[reason ?? "score_unavailable"]();

const noticeDescription = (view: CompareResult): string =>
  noticeDescriptions[view.reason ?? "score_unavailable"](view);

/** Which side has the higher number: `none` when a number is missing. */
type Outcome = "a" | "b" | "tie" | "none";

const signs: Readonly<Record<string, Outcome>> = { "1": "a", "-1": "b", "0": "tie" };

const outcome = (a: number | null, b: number | null): Outcome =>
  a === null || b === null ? "none" : (signs[String(Math.sign(a - b))] ?? "tie");

/** The score of a side; a comparable view always has one. */
const points = (side: SideResult): number => side.score ?? 0;

const verdictTitle = (view: CompareResult): string => {
  const titles: Readonly<Record<Outcome, () => string>> = {
    a: () => m.default_domain_leads_overall_78504e90({ domain: view.a.domain }),
    b: () => m.default_domain_leads_overall_78504e90({ domain: view.b.domain }),
    tie: m.default_it_s_a_tie_abecd39c,
    none: m.default_it_s_a_tie_abecd39c,
  };
  return titles[outcome(points(view.a), points(view.b))]();
};

const methodologyOf = (view: CompareResult): string => view.methodologyVersion ?? "legacy";

/** The values of a verdict sentence: both sites, both scores, the methodology and the difference. */
const winValues = (
  view: CompareResult,
  winner: SideResult,
  loser: SideResult,
): {
  readonly winner: string;
  readonly winner_score: string;
  readonly loser: string;
  readonly loser_score: string;
  readonly methodology: string;
  readonly diff: string;
} => ({
  winner: winner.domain,
  winner_score: String(points(winner)),
  loser: loser.domain,
  loser_score: String(points(loser)),
  methodology: methodologyOf(view),
  diff: String(Math.abs(points(winner) - points(loser))),
});

const winDescription = (view: CompareResult, winner: SideResult, loser: SideResult): string =>
  m.default_winner_measured_winner_score_100_stable_a9ba5ea3(winValues(view, winner, loser));

const tieDescription = (view: CompareResult): string =>
  m.default_both_websites_measured_score_100_stable_a7c15530({
    score: String(points(view.a)),
    methodology: methodologyOf(view),
  });

/** The verdict of two headline scores of methodology 2027-01, with the difference in points. */
const headlineWinDescription = (
  view: CompareResult,
  winner: SideResult,
  loser: SideResult,
): string => m.web_winner_scored_winner_score_100_and_59a540a0(winValues(view, winner, loser));

const headlineDescription = (view: CompareResult): string => {
  const descriptions: Readonly<Record<Outcome, () => string>> = {
    a: () => headlineWinDescription(view, view.a, view.b),
    b: () => headlineWinDescription(view, view.b, view.a),
    tie: () =>
      m.web_both_websites_scored_score_100_under_9d3d3799({
        score: String(points(view.a)),
        methodology: methodologyOf(view),
      }),
    none: () => compareScoreSummary(view),
  };
  return descriptions[outcome(points(view.a), points(view.b))]();
};

/** Neutral primary trophy whenever either site leads; equals icon on a tie. */
const verdictIcons: Readonly<Record<Outcome, readonly [icon: string, background: string]>> = {
  a: ["ph-trophy-bold text-primary", "bg-primary/15"],
  b: ["ph-trophy-bold text-primary", "bg-primary/15"],
  tie: ["ph-equals-bold text-base-content/65", "bg-base-content/10"],
  none: ["ph-equals-bold text-base-content/65", "bg-base-content/10"],
};

const VerdictIcon = ({ view }: { readonly view: CompareResult }): ReactElement => {
  const [icon, background] = verdictIcons[outcome(points(view.a), points(view.b))];
  return (
    <div className="shrink-0">
      <span className={`size-10 flex items-center justify-center rounded-full ${background}`}>
        <span className={`size-5 ${icon}`} aria-hidden="true" />
      </span>
    </div>
  );
};

const verdictDescription = (view: CompareResult): string => {
  if (view.a.outcome === "scored" && view.b.outcome === "scored") return headlineDescription(view);
  const descriptions: Readonly<Record<Outcome, () => string>> = {
    a: () => winDescription(view, view.a, view.b),
    b: () => winDescription(view, view.b, view.a),
    tie: () => tieDescription(view),
    none: () => tieDescription(view),
  };
  return descriptions[outcome(points(view.a), points(view.b))]();
};

const profileValues: Readonly<Record<ProfileState["kind"], (state: ProfileState) => string>> = {
  score: (state) => (state.kind === "score" ? `${state.score}/100` : ""),
  not_applicable: () => m.default_not_applicable_71bf4fd9(),
  not_available: () => m.default_not_available_26bb30af(),
};

const profileValue = (state: ProfileState): string => profileValues[state.kind](state);

const scoreOf = (state: ProfileState): number | null =>
  state.kind === "score" ? state.score : null;

/** The text of a difference of two numbers, by its outcome. */
const deltaTexts = (
  view: CompareResult,
  points: number,
  texts: {
    readonly none: () => string;
    readonly tie: () => string;
    readonly lead: (domain: string, points: string) => string;
  },
): Readonly<Record<Outcome, () => string>> => ({
  none: texts.none,
  tie: texts.tie,
  a: () => texts.lead(view.a.domain, String(points)),
  b: () => texts.lead(view.b.domain, String(points)),
});

const profileDelta = (a: ProfileState, b: ProfileState, view: CompareResult): string => {
  const left = scoreOf(a);
  const right = scoreOf(b);
  return deltaTexts(view, Math.abs((left ?? 0) - (right ?? 0)), {
    none: m.default_no_direct_profile_comparison_961e11bd,
    tie: m.default_equal_profile_scores_4ea84d3f,
    lead: (domain, points) =>
      m.default_points_point_profile_advantage_for_domain_42d40f14({ points, domain }),
  })[outcome(left, right)]();
};

const diffText = (pair: CategoryPair, view: CompareResult): string =>
  deltaTexts(view, Math.abs((pair.a ?? 0) - (pair.b ?? 0)), {
    none: m.default_no_measured_score_to_compare_7a44fa94,
    tie: m.default_tied_6c09cbf5,
    lead: (domain, points) => m.default_domain_leads_by_points_pts_c00408ad({ domain, points }),
  })[outcome(pair.a, pair.b)]();

const statusStyles: Readonly<Record<string, readonly [icon: string, bg: string, text: string]>> = {
  pass: ["ph-check-bold", "bg-success/15", "text-success-strong"],
  fail: ["ph-x-bold", "bg-error/15", "text-error-strong"],
  partial: ["ph-minus-bold", "bg-warning/15", "text-warning-strong"],
};

const noStyle = ["ph-minus", "bg-base-content/10", "text-base-content/65"] as const;

const checkpointStatusLabel = (status: string): string => {
  switch (status) {
    case "pass":
      return m.default_passed_6928f697();
    case "fail":
      return m.default_failed_312c054e();
    case "partial":
      return m.default_partial_6fc229a0();
    case "skip":
      return m.default_skipped_39ee0b09();
    default:
      return status;
  }
};

const SideNote = ({
  text,
  caveat,
}: {
  readonly text: string | null;
  readonly caveat: boolean;
}): ReactElement | null =>
  text === null ? null : caveat ? (
    <p className="text-xs text-base-content/65 italic mt-1 sm:pl-8 leading-relaxed flex items-start gap-1.5 break-words">
      <span
        className="ph-shield-warning-bold size-3 text-warning-strong shrink-0 mt-0.5"
        aria-hidden="true"
      />
      <span>{text}</span>
    </p>
  ) : (
    <p className="text-xs text-base-content/65 mt-1 sm:pl-8 leading-relaxed break-words">{text}</p>
  );

const CheckpointOutcome = ({ side }: { readonly side: CheckpointSide }): ReactElement => {
  const [icon, bg, tone] = statusStyles[side.status] ?? noStyle;
  return (
    <div className="px-3 pb-3">
      <div className="flex items-center gap-2">
        <div className={`shrink-0 flex items-center justify-center size-6 rounded-full ${bg}`}>
          <span className={`${icon} size-3 ${tone}`} aria-hidden="true" />
        </div>
        <span className={`text-xs font-mono font-medium ${tone}`}>
          <span className="sr-only">{checkpointStatusLabel(side.status)} </span>
          {side.score === null || side.maxScore === null
            ? m.default_n_a_2a62c25b()
            : `${side.score}/${side.maxScore}`}
        </span>
      </div>
      <SideNote text={side.details} caveat={false} />
      <SideNote text={side.caveat} caveat />
    </div>
  );
};

const CheckpointResult = ({ side }: { readonly side: CheckpointSide | null }): ReactElement =>
  side === null ? (
    <div className="px-3 pb-3">
      <span className="text-xs text-base-content/65">-</span>
    </div>
  ) : (
    <CheckpointOutcome side={side} />
  );

const CheckpointRow = ({ pair }: { readonly pair: CheckpointPair }): ReactElement => (
  <div className="border-t border-base-content/5">
    <div className="grid grid-cols-2 gap-x-4">
      <div className="col-span-2 px-3 pt-2.5 pb-1">
        <span className="text-xs font-medium text-base-content/65">{pair.name}</span>
        {pair.chip !== null && (
          <CheckpointChips
            definition={{
              stage: pair.chip.stage,
              strength: pair.chip.strength,
              strengthSource: pair.chip.strengthSource,
              evidenceType: pair.chip.evidenceType,
              arPracticeIds: pair.chip.arPracticeIds,
            }}
            aggregate={
              pair.chip.failRate === null ? null : { applicableFailRate: pair.chip.failRate }
            }
            detailPath={pair.chip.detailPath}
            className="mt-1.5"
          />
        )}
      </div>
      <CheckpointResult side={pair.a} />
      <CheckpointResult side={pair.b} />
    </div>
  </div>
);

/** The name of a site in a column head or a row: lower case, as the visitor typed it. */
const SiteName = ({
  domain,
  className = "",
}: {
  readonly domain: string;
  readonly className?: string;
}): ReactElement => (
  <span className={`block min-w-0 truncate ${className}`} title={domain}>
    {domain}
  </span>
);

/**
 * One site in a category row: the favicon, the name, the score and the difference in points on
 * the first line, and a bar on the scale of 0 to 100 below. The bars of the two sites share the
 * scale, so their lengths compare. The leading bar has the primary color; the other bar is
 * neutral. The favicon is decoration: the name identifies the site.
 */
const CategoryBar = ({
  domain,
  score,
  leading,
  delta,
}: {
  readonly domain: string;
  readonly score: number | null;
  readonly leading: boolean;
  readonly delta: string;
}): ReactElement => (
  <div className="flex flex-col gap-1.5">
    <div className="flex min-w-0 items-center gap-2">
      <CompanyBadge url={`https://${domain}`} name={domain} size="xs" aria-hidden="true" />
      <SiteName domain={domain} className="flex-1 text-xs text-base-content/70" />
      <span
        className={`w-8 shrink-0 text-right text-sm tabular-nums ${leading ? "font-bold" : "text-base-content/80"}`}
      >
        {score ?? m.default_n_a_2a62c25b()}
      </span>
      <span
        className={`w-10 shrink-0 text-right text-xs font-semibold tabular-nums ${leading ? "text-primary" : "text-base-content/65"}`}
        aria-hidden="true"
      >
        {delta}
      </span>
    </div>
    <div className="h-2.5 w-full rounded-full bg-base-300/60 overflow-hidden" aria-hidden="true">
      <div
        className={`h-full rounded-full ${leading ? "bg-primary" : "bg-base-content/35"}`}
        style={{ width: `${score ?? 0}%` }}
      />
    </div>
  </div>
);

/** The difference in points next to a bar: `+N` for the leading site, `±0` for a tie. */
const barDelta = (lead: Outcome, side: "a" | "b", points: number): string => {
  if (lead === "tie") return "±0";
  return lead === side ? `+${points}` : "";
};

const CategoryCard = ({
  pair,
  view,
}: {
  readonly pair: CategoryPair;
  readonly view: CompareResult;
}): ReactElement => {
  const lead = outcome(pair.a, pair.b);
  const points = Math.abs((pair.a ?? 0) - (pair.b ?? 0));
  return (
    <Card variant="default" surface="default" size="md">
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <span
            className={`size-5 shrink-0 ${categoryIcon(pair.slug) ?? categoryIcon(pair.id) ?? ""}`}
            aria-hidden="true"
          />
          <h3 className={`font-display font-bold text-base flex-1 ${headingWordSpacing}`}>
            {pair.label}
          </h3>
          <Badge variant="outline">{pair.weight}%</Badge>
        </div>
        <div className="flex flex-col gap-2">
          <CategoryBar
            domain={view.a.domain}
            score={pair.a}
            leading={lead === "a"}
            delta={barDelta(lead, "a", points)}
          />
          <CategoryBar
            domain={view.b.domain}
            score={pair.b}
            leading={lead === "b"}
            delta={barDelta(lead, "b", points)}
          />
        </div>
        <p className="text-xs text-base-content/70">{diffText(pair, view)}</p>
        <details className="border-t border-base-content/5 pt-2 -mb-1 group">
          <summary className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs text-base-content/65 hover:text-base-content/80 transition-colors cursor-pointer list-none [&::-webkit-details-marker]:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring">
            <span>{m.default_show_checkpoints_ae953e35()}</span>
            <span
              className="ph-caret-down size-3 transition-transform duration-200 group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <div className="border-t border-base-content/5 pt-2 mt-2">
            <div className="grid grid-cols-2 gap-x-4 px-1 text-xs font-medium text-base-content/70">
              <SiteName domain={view.a.domain} className="pb-2 px-3" />
              <SiteName domain={view.b.domain} className="pb-2 px-3" />
            </div>
            {pair.checkpoints.map((checkpoint) => (
              <CheckpointRow key={checkpoint.id} pair={checkpoint} />
            ))}
          </div>
        </details>
      </div>
    </Card>
  );
};

const withheldLabel = (view: CompareResult): string =>
  view.reason === "score_unavailable"
    ? m.default_score_unavailable_ec5089d1()
    : m.default_comparison_withheld_2a9b43f9();

const bandBackgrounds: Readonly<Record<ScoreBand, string>> = {
  green: "bg-success",
  orange: "bg-warning",
  red: "bg-error",
};

/**
 * The band of a score. A comparison of contract 4.0 sends the bands of its methodology (green
 * from 75 under 2027-01), the same bands as the report. An older comparison has no bands and
 * keeps the historical scale.
 */
const sideBand = (view: CompareResult, score: number): ScoreBand =>
  rankingBand(score, view.bands) ?? scoreBand(score);

/**
 * The score of a site with a score. From the `sm` width, a gauge shows it: one arc in the color
 * of the score band, with the score and the grade in the center. Below `sm`, a compact block
 * shows the score, the grade and one bar, so the two sites fit side by side on a phone. The
 * block stays in the accessibility tree at each width: the gauge is a drawing.
 */
const ScoreFigure = ({
  view,
  side,
  score,
  id,
}: {
  readonly view: CompareResult;
  readonly side: SideResult;
  readonly score: number;
  readonly id: string;
}): ReactElement => {
  const band = sideBand(view, score);
  const tone = scoreColor(score, band) ?? "";
  return (
    <>
      <div className="hidden sm:block" aria-hidden="true">
        <SegmentedGauge
          id={id}
          segments={side.segments.map((segment) => ({ ...segment, color: "band" }))}
          overallScore={score}
          band={band}
          grade={side.grade ?? undefined}
          size="md"
          showGrade
          showLegend={false}
        />
      </div>
      <div className="w-full max-w-40 sm:sr-only">
        <dl className="flex items-baseline justify-center gap-2">
          <dt className="sr-only">{m.rendering_score_4785b26f()}</dt>
          <dd>
            <p className={`text-score text-5xl leading-none ${tone}`}>{score}</p>
          </dd>
          {side.grade !== null && (
            <>
              <dt className="sr-only">{m.web_grade_3f78665e()}</dt>
              <dd>
                <p className={`text-score text-2xl leading-none ${tone}`}>{side.grade}</p>
              </dd>
            </>
          )}
        </dl>
        <div
          className="mt-3 h-2 w-full rounded-full bg-base-300/60 overflow-hidden"
          aria-hidden="true"
        >
          <div
            className={`h-full rounded-full ${bandBackgrounds[band]}`}
            style={{ width: `${score}%` }}
          />
        </div>
      </div>
    </>
  );
};

/** The text of a side without a comparable score: its outcome or the reason of the withholding. */
const sideOutcomeText = (view: CompareResult, side: SideResult): string => {
  if (side.outcome === "not_measurable") return groupTitles["not-measurable"]();
  if (side.outcome === "incomplete") return m.web_incomplete_scan_dc63e558();
  return side.score === null ? withheldLabel(view) : `${side.grade ?? ""} ${side.score}/100`;
};

const SideNotes = ({ side }: { readonly side: SideResult }): ReactElement => (
  <>
    {side.outcomeReason && (
      <p className="max-w-xs text-center text-xs text-base-content/65">
        {outcomeReason(side.outcomeReason)}
      </p>
    )}
    {side.outcome === undefined && side.methodologyVersion && (
      <p className="max-w-xs text-center text-xs text-base-content/65">
        {groupTitles.historical()} ({side.methodologyVersion})
      </p>
    )}
  </>
);

/** One column of the scoreboard: the site, its score and the link to its full report. */
const SideScore = ({
  locale,
  view,
  side,
  report,
}: {
  readonly locale: string;
  readonly view: CompareResult;
  readonly side: SideResult;
  readonly report: "a" | "b";
}): ReactElement => (
  <div id={`compare-score-${report}`} className="flex min-w-0 flex-col items-center gap-3">
    <div className="flex max-w-full min-w-0 items-center gap-2">
      <CompanyBadge
        url={`https://${side.domain}`}
        name={side.domain}
        size="sm"
        aria-hidden="true"
      />
      <h2
        className="min-w-0 truncate font-display font-bold text-sm sm:text-lg"
        title={side.domain}
      >
        {side.domain}
      </h2>
    </div>
    {view.comparable && side.score !== null ? (
      <ScoreFigure view={view} side={side} score={side.score} id={`gauge-${report}`} />
    ) : (
      <p className="text-score text-center text-lg sm:text-2xl">{sideOutcomeText(view, side)}</p>
    )}
    <SideNotes side={side} />
    <TextLink
      href={`/${locale}/scan/${encodeURIComponent(side.domain)}`}
      variant="primary"
      size="sm"
      trailingIcon="ph-arrow-right-bold"
      data-report-link={report}
    >
      {m.default_full_report_b82613e0()}
    </TextLink>
  </div>
);

/** The categories that each site leads, and the tied categories. */
const Wins = ({ view }: { readonly view: CompareResult }): ReactElement => (
  <dl className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-center max-w-full sm:shrink-0">
    {(
      [
        [view.wins.a, view.a.domain, ""],
        [view.wins.tied, m.default_tied_6c09cbf5(), "text-base-content/70"],
        [view.wins.b, view.b.domain, ""],
      ] as const
    ).map(([count, label, tone]) => (
      <div key={label} className="flex flex-col-reverse min-w-0">
        <dt className="text-xs text-base-content/70 max-w-[9rem] truncate" title={label}>
          {label}
        </dt>
        <dd className={`text-score text-2xl ${tone}`}>{count}</dd>
      </div>
    ))}
  </dl>
);

/**
 * The scoreboard: the verdict first, then the two scores side by side at each width, then the
 * verdict in numbers. On a phone the verdict and both scores fit in the first screen.
 */
const Scoreboard = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: CompareResult;
}): ReactElement => (
  <Card id="compare-overview" size="lg" surface="default">
    {view.comparable && (
      <div id="compare-verdict" className="flex items-center justify-center gap-3 mb-6">
        <VerdictIcon view={view} />
        <p
          className={`font-display font-bold text-lg sm:text-xl min-w-0 break-words [overflow-wrap:anywhere] hyphens-none ${headingWordSpacing}`}
        >
          {verdictTitle(view)}
        </p>
      </div>
    )}
    <div
      id="compare-scores"
      className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 sm:gap-6"
    >
      <SideScore locale={locale} view={view} side={view.a} report="a" />
      <IconButton
        icon="ph-arrows-left-right-bold"
        label={m.default_swap_domains_428130b1()}
        variant="ghost"
        size="sm"
        href={comparePath(locale, view.b.domain, view.a.domain)}
        title={m.default_swap_domains_428130b1()}
        className="mt-1 text-base-content/65 hover:text-base-content"
      />
      <SideScore locale={locale} view={view} side={view.b} report="b" />
    </div>
    {view.comparable && (
      <div className="mt-6 flex flex-col sm:flex-row items-center gap-4 border-t border-base-content/10 pt-6 text-center sm:text-left">
        <p className="flex-1 min-w-0 text-sm text-base-content/80">{verdictDescription(view)}</p>
        <Wins view={view} />
      </div>
    )}
  </Card>
);

/** The sides of a comparison of contract 4.0, each with its score composition. */
const compositionSides = (
  view: CompareResult,
): ReadonlyArray<{ readonly side: SideResult; readonly categories: ReadonlyArray<StepCategory> }> =>
  view.a.composition === undefined || view.b.composition === undefined
    ? []
    : [
        { side: view.a, categories: view.a.composition },
        { side: view.b, categories: view.b.composition },
      ];

/**
 * The report of the compared scan. A later scan of the site does not change it, so a category
 * row opens the same score that the row shows.
 */
const reportPath = (locale: string, side: SideResult): string => {
  const domain = encodeURIComponent(side.domain);
  return side.scanId === undefined
    ? latestPath(locale, domain)
    : snapshotPath(locale, domain, side.scanId);
};

/**
 * How the score of each site is built: the same composition as the scan report, one card per
 * site. A category row links to that category in the report of the compared scan.
 */
const Compositions = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: CompareResult;
}): ReactElement | null => {
  const sides = compositionSides(view);
  return sides.length === 0 ? null : (
    <section
      id="compare-composition"
      aria-labelledby="compare-composition-title"
      className="space-y-4"
    >
      <Eyebrow as="h2" id="compare-composition-title">
        {m.web_how_the_score_is_built_a7ac4262()}
      </Eyebrow>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {sides.map(({ side, categories }) => (
          <Card key={side.domain} size="md" surface="default" data-compare-composition="">
            <h3 className="flex min-w-0 items-center gap-2">
              <CompanyBadge
                url={`https://${side.domain}`}
                name={side.domain}
                size="xs"
                aria-hidden="true"
              />
              <SiteName domain={side.domain} className="text-sm font-semibold" />
            </h3>
            <CompositionTable
              className="mt-2"
              categories={categories}
              locale={locale}
              href={(id) => `${reportPath(locale, side)}#cat-${id}`}
              caption={`${side.domain}: ${m.web_category_scores_and_the_points_that_8b4a93f9()}`}
            />
          </Card>
        ))}
      </div>
    </section>
  );
};

/** The category cards of a comparison: one card per category, with the paired checkpoints. */
const CategoryCards = ({ view }: { readonly view: CompareResult }): ReactElement => (
  <>
    {view.categories.map((pair) => (
      <CategoryCard key={pair.id} pair={pair} view={view} />
    ))}
  </>
);

/**
 * A comparison of methodology 2027-01 has headline outcomes on both sides. Its four categories
 * give a radar of a diamond, or of a triangle when a site has no Agent interfaces, so the page
 * shows the category cards only. A stored comparison of an older methodology keeps its radar.
 */
const hasRadar = (view: CompareResult): boolean =>
  view.a.outcome === undefined && view.b.outcome === undefined;

const CompareResults = ({ view }: { readonly view: CompareResult }): ReactElement =>
  hasRadar(view) ? (
    <ResultTabs view={view} />
  ) : (
    <section id="compare-results" aria-labelledby="compare-results-title" className="space-y-4">
      <Eyebrow as="h2" id="compare-results-title">
        {m.default_categories_a8a3fc8f()}
      </Eyebrow>
      <CategoryCards view={view} />
    </section>
  );

const ResultTabs = ({ view }: { readonly view: CompareResult }): ReactElement => {
  const [tab, setTab] = useState<"categories" | "radar">("categories");
  const rightAxes = new Map(view.b.segments.map((segment) => [segment.target, segment]));
  const shared = view.a.segments.flatMap((a) => {
    const b = rightAxes.get(a.target);
    return b === undefined ? [] : [{ a: { ...a, axis: a.label }, b: { ...b, axis: a.label } }];
  });
  return (
    <div id="compare-results" className="space-y-4">
      <Tabs
        id="compare-result-tabs"
        mode="tabs"
        ariaLabel={m.default_comparison_views_66d7b6bc()}
        active={tab}
        onChange={(next) => setTab(next === "radar" ? "radar" : "categories")}
        tabs={[
          { id: "categories", label: m.default_categories_a8a3fc8f() },
          { id: "radar", label: m.default_radar_d28bb7a5() },
        ]}
      />
      <TabPanel tabsId="compare-result-tabs" tab="radar" active={tab === "radar"}>
        <Card size="lg" surface="default">
          {tab === "radar" &&
            (shared.length < 3 ? (
              <p>{m.web_a_radar_chart_requires_three_categories_1f553b4b()}</p>
            ) : (
              <ComparisonRadarChart
                id="compare-radar"
                data1={shared.map(({ a }) => a)}
                data2={shared.map(({ b }) => b)}
                domain1={view.a.domain}
                domain2={view.b.domain}
                height={420}
                showWeights
              />
            ))}
        </Card>
      </TabPanel>
      <TabPanel
        tabsId="compare-result-tabs"
        tab="categories"
        active={tab === "categories"}
        className="space-y-4"
      >
        <CategoryCards view={view} />
      </TabPanel>
    </div>
  );
};

const CompareResultView = ({
  context,
  view,
}: {
  readonly context: PageContext;
  readonly view: CompareResult;
}): ReactElement => {
  const { locale } = context;
  return (
    <>
      <div className="content-product px-4 sm:px-6 pt-6 pb-8 sm:pt-14 sm:pb-12">
        <div className="space-y-6 sm:space-y-8">
          <div>
            <TextLink href={`/${locale}/compare`} variant="muted" size="sm" icon="ph-arrow-left">
              {m.default_compare_d78c5032()}
            </TextLink>
            <DisplayHeading
              level="h1"
              size="md"
              editorial
              className={`mt-3 sm:mt-4 text-center ${pairTitleClass}`}
            >
              {m.default_domain_a_vs_domain_b_40bd62d1({
                domain_a: view.a.domain,
                domain_b: view.b.domain,
              })}
            </DisplayHeading>
          </div>
          {!view.comparable && (
            <AlertCard
              editorial
              headingLevel="h2"
              icon="ph-warning-bold"
              iconColor="warning"
              title={noticeTitle(view.reason)}
              description={noticeDescription(view)}
            />
          )}
          <Scoreboard locale={locale} view={view} />
          {[view.a, view.b].map((side, index) =>
            side.waf === null ? null : (
              <Callout key={side.domain} type="warning" className="my-0">
                <p id={`compare-waf-notice-${index === 0 ? "a" : "b"}`}>
                  {m.default_domain_uses_provider_bot_protection_scores_f6d6e9d0({
                    domain: side.domain,
                    provider: side.waf,
                  })}
                </p>
              </Callout>
            ),
          )}
          {view.comparable && (
            <>
              <div id="compare-stages-result" className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[view.a, view.b].map((side) => (
                  <Card key={side.domain} size="sm" surface="default">
                    <div className="mb-3 flex min-w-0 items-center gap-2">
                      <CompanyBadge
                        url={`https://${side.domain}`}
                        name={side.domain}
                        size="xs"
                        aria-hidden="true"
                      />
                      <SiteName domain={side.domain} className="text-sm font-semibold" />
                    </div>
                    <StageStrip
                      checkpoints={side.stages}
                      label={m.default_results_per_stage_for_domain_f0a6afae({
                        domain: side.domain,
                      })}
                    />
                  </Card>
                ))}
              </div>
              <ResultDisclosure
                id="compare-profiles"
                icon="ph-funnel-bold"
                title={m.default_readiness_profiles_eea5d13d()}
                subtitle={view.methodologyVersion ?? m.default_legacy_24b675f4()}
              >
                {view.profiles.length > 0 && (
                  <div
                    className="hidden sm:grid sm:grid-cols-3 gap-3 pb-2 mb-3 border-b border-base-content/10 text-xs font-medium text-base-content/70"
                    aria-hidden="true"
                  >
                    <span />
                    <SiteName domain={view.a.domain} className="text-right" />
                    <SiteName domain={view.b.domain} className="text-right" />
                  </div>
                )}
                <dl className="divide-y divide-base-content/[0.07] sm:divide-y-0 sm:space-y-3">
                  {view.profiles.map((profile) => (
                    <div
                      key={profile.label}
                      className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1.5 py-3 first:pt-0 last:pb-0 sm:py-0 text-sm"
                    >
                      <dt className="col-span-2 sm:col-span-1 font-medium sm:font-normal">
                        {profile.label}
                      </dt>
                      <dd className="min-w-0 sm:text-right tabular-nums">
                        <span
                          className="block sm:sr-only text-xs text-base-content/65 truncate"
                          title={view.a.domain}
                        >
                          {view.a.domain}
                        </span>
                        <span>{profileValue(profile.a)}</span>
                      </dd>
                      <dd className="min-w-0 sm:text-right tabular-nums">
                        <span
                          className="block sm:sr-only text-xs text-base-content/65 truncate"
                          title={view.b.domain}
                        >
                          {view.b.domain}
                        </span>
                        <span>{profileValue(profile.b)}</span>
                      </dd>
                      <dd className="col-span-2 sm:col-span-3 text-xs text-base-content/65">
                        {profileDelta(profile.a, profile.b, view)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </ResultDisclosure>
              <Compositions locale={locale} view={view} />
              <CompareResults view={view} />
            </>
          )}
        </div>
      </div>
      <PageFooter context={context} />
    </>
  );
};

const CompareUnavailable = ({ context }: { readonly context: PageContext }): ReactElement => (
  <>
    <section className="content-product px-4 sm:px-6 py-12">
      <AlertCard
        editorial
        headingLevel="h1"
        icon="ph-warning-bold"
        iconColor="error"
        title={m.default_error_f96c145b()}
        description={m.default_something_went_wrong_on_our_end_e14302d9()}
      />
    </section>
    <PageFooter context={context} />
  </>
);

const CompareStateView = ({
  context,
  view,
  notice,
}: {
  readonly context: PageContext;
  readonly view: CompareView;
  readonly notice: StartNotice | null;
}): ReactElement => {
  switch (view.state) {
    case "select":
      return <CompareForm context={context} view={view} />;
    case "pending":
      return <ComparePendingView context={context} view={view} notice={notice} />;
    case "compare":
      return <CompareResultView context={context} view={view} />;
    default: {
      const exhaustive: never = view;
      return exhaustive;
    }
  }
};

export const CompareLoadView = ({
  context,
  loaded,
  notice = null,
}: {
  readonly context: PageContext;
  readonly loaded: unknown;
  readonly notice?: StartNotice | null | undefined;
}): ReactElement | null => {
  const load = loadOf(loaded);
  if (load === undefined) {
    return null;
  }
  return load.kind === "view" ? (
    <CompareStateView context={context} view={load.view} notice={notice ?? null} />
  ) : (
    <CompareUnavailable context={context} />
  );
};

const isCompareLoad = (value: unknown): value is CompareLoad =>
  typeof value === "object" && value !== null && "kind" in value;

const loadOf = (value: unknown): CompareLoad | undefined =>
  isCompareLoad(value) ? value : undefined;
