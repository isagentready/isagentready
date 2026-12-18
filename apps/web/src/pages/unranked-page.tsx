import { m } from "@isagentready/i18n";
import type { UnrankedGroup, UnrankedView } from "@isagentready/rankings-page/model";
import { pageCount, visibleDomain } from "@isagentready/rankings-page/params";
import { CompanyBadge } from "@isagentready/ui/atoms/company-badge";
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";
import type { PageContext } from "../shell/context.ts";
import { groupTitles, outcomeReason } from "./ranking-outcomes.ts";
import { Frame, Title } from "./rankings/frame.tsx";
import { RankingLists, RebuildNotice } from "./rankings/lists.tsx";
import { scannedDate } from "./rankings-table.ts";
import { snapshotPath } from "./scan/paths.ts";
import { StateAction } from "./state-card.tsx";

const unrankedPageHref = (locale: string, group: UnrankedGroup, page: number): string =>
  page <= 1 ? `/${locale}/rankings/${group}` : `/${locale}/rankings/${group}?page=${page}`;

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** Why the website has no rank: the reason of the scan, or the version of an earlier methodology. */
const Outcome = ({
  group,
  site,
}: {
  readonly group: UnrankedGroup;
  readonly site: UnrankedView["sites"][number];
}): ReactElement | null => {
  if (group === "historical") {
    return (
      <p className="font-mono text-[11px] leading-[18px] text-muted">{site.methodologyVersion}</p>
    );
  }
  const reason = outcomeReason(site.reason);
  return reason === null ? null : <p className="text-[13px] leading-[18px] text-muted">{reason}</p>;
};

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
  const scanned = scannedDate(locale, site.completedAt);
  return (
    <li>
      <Link
        href={snapshotPath(
          locale,
          encodeURIComponent(site.domain),
          encodeURIComponent(site.scanId),
        )}
        className={`flex items-center gap-3 rounded-[14px] border border-border bg-base-200 p-[14px] transition-colors duration-200 hover:border-base-content/25 ${focusRing}`}
      >
        <CompanyBadge
          url={site.domain}
          name={domain}
          size="sm"
          className="!rounded-[9px] border border-border !bg-transparent !ring-0 [&>span]:font-display [&>span]:font-extrabold [&>span]:text-base-content"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-[2px]">
          <p className="truncate text-sm font-bold leading-[18px]" title={domain}>
            {domain}
          </p>
          <Outcome group={group} site={site} />
        </div>
        {scanned !== null && (
          <time
            dateTime={scanned.dateTime}
            className="shrink-0 font-mono text-[11px] uppercase leading-[14px] tracking-[0.04em] text-muted"
          >
            {scanned.text}
          </time>
        )}
        <span className="ph-arrow-right size-4 shrink-0 text-muted" aria-hidden="true" />
      </Link>
    </li>
  );
};

/** The link to another page of the list, or muted text at an end of the list. */
const Step = ({
  label,
  rel,
  href,
}: {
  readonly label: string;
  readonly rel: "prev" | "next";
  readonly href: string | null;
}): ReactElement =>
  href === null ? (
    <span className="text-[13px] leading-4 text-muted opacity-70">{label}</span>
  ) : (
    <Link
      href={href}
      rel={rel}
      className={`inline-flex min-h-11 items-center text-[13px] font-bold leading-4 text-primary underline-offset-4 hover:underline ${focusRing}`}
    >
      {label}
    </Link>
  );

const Pages = ({
  locale,
  view: { group, page, hasNext, sizes },
}: {
  readonly locale: string;
  readonly view: UnrankedView;
}): ReactElement | null =>
  page > 1 || hasNext ? (
    <nav
      aria-label={m.default_pagination_35136847()}
      className="flex items-center justify-between gap-3"
    >
      <Step
        label={m.web_previous_page_42b63909()}
        rel="prev"
        href={page > 1 ? unrankedPageHref(locale, group, page - 1) : null}
      />
      <p className="text-[13px] leading-[18px] tabular-nums text-muted">
        {sizes === undefined
          ? m.web_page_page_92f0fb36({ page: String(page) })
          : m.web_page_page_of_pages_52f4f4ee({
              page: String(page),
              pages: String(pageCount(sizes[group])),
            })}
      </p>
      <Step
        label={m.web_next_page_888c8aa5()}
        rel="next"
        href={hasNext ? unrankedPageHref(locale, group, page + 1) : null}
      />
    </nav>
  ) : null;

export const UnrankedPage = ({
  context,
  view,
}: {
  readonly context: PageContext;
  readonly view: UnrankedView;
}): ReactElement => {
  const { locale } = context;
  const title = groupTitles[view.group]();
  return (
    <Frame context={context} header={<Title>{title}</Title>}>
      <RankingLists locale={locale} current={view.group} sizes={view.sizes} />
      <RebuildNotice context={context} />
      {view.sites.length === 0 ? (
        <div className="flex flex-col items-center gap-[10px] rounded-[20px] border border-dashed border-[var(--field-border)] px-6 py-10 text-center">
          <h2 className="font-body text-lg font-bold leading-6 tracking-normal text-base-content">
            {m.web_no_websites_in_this_list_ca97d459()}
          </h2>
          <StateAction href={`/${locale}/rankings`}>{m.web_ranked_websites_446217d2()}</StateAction>
        </div>
      ) : (
        <div className="flex flex-col gap-[14px] rounded-[20px] border border-border bg-base-200 p-4 sm:p-6">
          <ul className="flex flex-col gap-[14px]" aria-label={title}>
            {view.sites.map((site) => (
              <UnrankedRow key={site.domain} locale={locale} group={view.group} site={site} />
            ))}
          </ul>
          <Pages locale={locale} view={view} />
        </div>
      )}
    </Frame>
  );
};
