import { m } from "@isagentready/i18n";
import type { UnrankedGroup, UnrankedView } from "@isagentready/rankings-page/model";
import { visibleDomain } from "@isagentready/rankings-page/params";
import { Badge } from "@isagentready/ui/atoms/badge";
import { CompanyBadge } from "@isagentready/ui/atoms/company-badge";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { PillNav } from "@isagentready/ui/atoms/pill-nav";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import { EmptyState } from "@isagentready/ui/features/empty-state";
import { Link } from "@isagentready/ui/link";
import { useEffect, type ReactElement } from "react";
import type { PageContext } from "../shell/context.ts";
import { PageFooter } from "../shell/page-layout.tsx";
import { snapshotPath } from "./scan/paths.ts";
import { groupTitles, outcomeReason } from "./ranking-outcomes.ts";

const groups: ReadonlyArray<UnrankedGroup> = ["not-measurable", "incomplete", "historical"];

const groupIcons: Readonly<Record<UnrankedGroup | "ranked", string>> = {
  ranked: "ph-trophy-duotone",
  "not-measurable": "ph-shield-warning-duotone",
  incomplete: "ph-hourglass-medium-duotone",
  historical: "ph-clock-counter-clockwise-duotone",
};

/**
 * The notice of the rankings rebuild after the cutover: one line above the list. The stage
 * setting `RANKINGS_REBUILD_NOTICE` turns it on (`shell/rankings-notice-binding.ts`).
 */
export const RebuildNotice = ({
  context,
}: {
  readonly context: PageContext;
}): ReactElement | null =>
  context.shell.rankingsRebuildNotice ? (
    <p
      id="rankings-rebuild-notice"
      className="mb-3 flex items-start gap-2 text-sm text-base-content/80"
    >
      <span
        className="ph-arrows-clockwise-bold mt-0.5 size-4 shrink-0 text-primary"
        aria-hidden="true"
      />
      <span>
        <strong className="font-semibold text-base-content">
          {m.web_we_are_rebuilding_the_rankings_faa06654()}.
        </strong>
        {/* The notice stays on one line. The full Dutch text needs about 1000 px, so the
            explanation shows from 1280 px up (#287). */}
        <span className="hidden xl:inline">
          {" "}
          {m.web_each_new_scan_uses_methodology_version_e61602f9({
            version: context.shell.methodology.version,
          })}
        </span>
      </span>
    </p>
  ) : null;

/**
 * The switch between the result sets: the ranked websites and the three lists of sites without a
 * current rank. The active set has the active pill and `aria-current`. An industry page shows a
 * part of the ranked websites, so "Ranked websites" is the current set there, but its link leads
 * to the list of all industries (`aria-current="true"`).
 *
 * A phone shows the switch as one row that scrolls, so the list starts higher. The row scrolls
 * the active set into view.
 */
const RESULT_SETS_ID = "ranking-lists";

const phoneRow = [
  "mb-4 sm:mb-6",
  "max-sm:flex max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:overscroll-x-contain max-sm:rounded-full",
  "max-sm:pr-8 max-sm:[scrollbar-width:none] max-sm:[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]",
  "max-sm:[&>a]:shrink-0 max-sm:[&>a]:whitespace-nowrap",
].join(" ");

export const RankingLists = ({
  locale,
  current,
}: {
  readonly locale: string;
  readonly current: UnrankedGroup | "ranked" | "industry";
}): ReactElement => {
  useEffect(() => {
    const nav = document.getElementById(RESULT_SETS_ID);
    const active = nav?.querySelector("[aria-current]");
    if (nav !== null && nav !== undefined && active instanceof HTMLElement) {
      nav.scrollLeft = Math.max(0, active.offsetLeft - nav.offsetLeft - 16);
    }
  }, [current]);
  return (
    <PillNav
      id={RESULT_SETS_ID}
      label={m.web_result_sets_942a3f5f()}
      active={current === "industry" ? "ranked" : current}
      activeCurrent={current === "industry" ? "true" : "page"}
      variant="segmented"
      className={phoneRow}
      items={[
        {
          id: "ranked",
          label: m.web_ranked_websites_446217d2(),
          icon: groupIcons.ranked,
          href: `/${locale}/rankings`,
        },
        ...groups.map((group) => ({
          id: group,
          label: groupTitles[group](),
          icon: groupIcons[group],
          href: `/${locale}/rankings/${group}`,
        })),
      ]}
    />
  );
};

const unrankedPageHref = (locale: string, group: UnrankedGroup, page: number): string =>
  page <= 1 ? `/${locale}/rankings/${group}` : `/${locale}/rankings/${group}?page=${page}`;

const UnrankedRow = ({
  locale,
  group,
  site,
}: {
  readonly locale: string;
  readonly group: UnrankedGroup;
  readonly site: UnrankedView["sites"][number];
}): ReactElement => {
  const domain = visibleDomain(site.domain);
  const reason = outcomeReason(site.reason);
  return (
    <li>
      <Link
        href={snapshotPath(
          locale,
          encodeURIComponent(site.domain),
          encodeURIComponent(site.scanId),
        )}
        className="group block rounded-[1.25rem] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <Card
          variant="default"
          surface="default"
          size="sm"
          className="transition-[box-shadow] duration-200 group-hover:ring-1 group-hover:ring-base-content/20"
        >
          <div className="flex items-center gap-3">
            <CompanyBadge url={site.domain} name={domain} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-sm truncate" title={domain}>
                {domain}
              </p>
              {group !== "historical" && reason !== null && (
                <p className="mt-0.5 text-xs sm:text-sm text-base-content/65">{reason}</p>
              )}
            </div>
            {group === "historical" && (
              <Badge variant="subtle" size="sm" className="shrink-0">
                {site.methodologyVersion}
              </Badge>
            )}
            <span
              className="ph-arrow-right-bold size-4 shrink-0 text-base-content/65 transition-transform duration-200 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </div>
        </Card>
      </Link>
    </li>
  );
};

export const UnrankedPage = ({
  context,
  view,
}: {
  readonly context: PageContext;
  readonly view: UnrankedView;
}): ReactElement => {
  const { locale } = context;
  return (
    <>
      <section className="content-product px-4 sm:px-6 py-8 sm:py-12">
        <div className="mb-8 sm:mb-10">
          <DisplayHeading level="h1" size="md" editorial>
            {groupTitles[view.group]()}
          </DisplayHeading>
        </div>
        <RankingLists locale={locale} current={view.group} />
        <RebuildNotice context={context} />
        {view.sites.length === 0 ? (
          <EmptyState
            editorial
            headingLevel="h2"
            icon={groupIcons[view.group]}
            title={m.web_no_websites_in_this_list_ca97d459()}
          >
            <Button variant="primary" shape="pill" href={`/${locale}/rankings`} className="mt-2">
              {m.web_ranked_websites_446217d2()}
            </Button>
          </EmptyState>
        ) : (
          <ul className="flex flex-col gap-2" aria-label={groupTitles[view.group]()}>
            {view.sites.map((site) => (
              <UnrankedRow key={site.domain} locale={locale} group={view.group} site={site} />
            ))}
          </ul>
        )}
        {(view.page > 1 || view.hasNext) && (
          <nav
            aria-label={m.default_pagination_35136847()}
            className="mt-8 flex items-center justify-center gap-3"
          >
            {view.page > 1 && (
              <Button
                variant="outline"
                shape="pill"
                size="sm"
                icon="ph-caret-left-bold"
                rel="prev"
                href={unrankedPageHref(locale, view.group, view.page - 1)}
              >
                {m.web_previous_page_42b63909()}
              </Button>
            )}
            {view.hasNext && (
              <Button
                variant="outline"
                shape="pill"
                size="sm"
                trailingIcon="ph-caret-right-bold"
                rel="next"
                href={unrankedPageHref(locale, view.group, view.page + 1)}
              >
                {m.web_next_page_888c8aa5()}
              </Button>
            )}
          </nav>
        )}
      </section>
      <PageFooter context={context} />
    </>
  );
};
