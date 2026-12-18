/** The results of a rankings view: the table with its pages, or the state of an empty list. */
import { m } from "@isagentready/i18n";
import type { RankingsView } from "@isagentready/rankings-page/model";
import { PAGE_SIZE, withFilter } from "@isagentready/rankings-page/params";
import { pageHref, pageNumbers } from "@isagentready/ui/atoms/pagination";
import { CategoryRankingTable } from "@isagentready/ui/features/category-ranking-table";
import { RankingTable } from "@isagentready/ui/features/ranking-table";
import { formatInteger } from "@isagentready/ui/helpers";
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";
import { isPastEnd } from "../rankings-route.ts";
import { tableHeaders, tableRows } from "../rankings-table.ts";
import { StateAction, StateCard } from "../state-card.tsx";
import { pathOf } from "./view-path.ts";

type ViewProps = { readonly locale: string; readonly view: RankingsView };

/** The path of the view without a search, a grade and a category. */
const allWebsitesPath = (locale: string, view: RankingsView, category: string | null): string =>
  pathOf(locale, view, withFilter(view.params, { search: "", grade: null, category }));

/**
 * No row matches the filters. With a search or a grade in a category, the first action removes
 * only the category. The second action removes every filter.
 */
const FilterEmpty = ({ locale, view }: ViewProps): ReactElement => {
  const inCategory =
    view.params.category !== null && (view.params.search !== "" || view.params.grade !== null);
  return (
    <StateCard
      title={m.web_no_websites_match_these_filters_d189e43b()}
      description={m.web_change_or_clear_the_filters_to_98cd3e7e()}
    >
      {inCategory && (
        <StateAction href={pathOf(locale, view, withFilter(view.params, { category: null }))}>
          {m.web_show_all_categories_c9bd5947()}
        </StateAction>
      )}
      <StateAction
        href={allWebsitesPath(locale, view, null)}
        variant={inCategory ? "outline" : "primary"}
      >
        {m.web_show_all_websites_6bb2d131()}
      </StateAction>
    </StateCard>
  );
};

const isFiltered = ({ params, stats }: RankingsView): boolean =>
  params.search !== "" || params.grade !== null || (params.category !== null && stats.total > 0);

/** The state of an empty list: page past the end, no filter matches, or no website is ranked yet. */
const EmptyResults = ({ locale, view }: ViewProps): ReactElement => {
  if (isPastEnd(view)) {
    return (
      <StateCard
        title={m.web_page_page_of_pages_52f4f4ee({
          page: String(view.params.page),
          pages: String(view.pages),
        })}
        description={m.web_this_page_is_past_the_end_b288f6b2()}
      >
        <StateAction href={pathOf(locale, view, { ...view.params, page: 1 })}>
          {m.web_go_to_page_1_be1a0a5e()}
        </StateAction>
      </StateCard>
    );
  }
  return isFiltered(view) ? (
    <FilterEmpty locale={locale} view={view} />
  ) : (
    <StateCard
      title={m.default_no_rankings_yet_8b5285f9()}
      description={m.web_no_websites_have_been_scanned_yet_20511695()}
    >
      <StateAction href={`/${locale}/`}>{m.default_scan_a_website_1240d944()}</StateAction>
    </StateCard>
  );
};

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const stepBase =
  "flex items-center justify-center gap-2 rounded-full border font-semibold max-lg:h-11 max-lg:flex-1 max-lg:text-sm max-lg:leading-[18px] lg:px-[14px] lg:py-2 lg:text-[13px] lg:leading-[17px]";

/** The link to the previous or the next page. At an end of the list it is text without a link. */
const PageStep = ({
  direction,
  href,
}: {
  readonly direction: "previous" | "next";
  readonly href: string | null;
}): ReactElement => {
  const previous = direction === "previous";
  const content = (
    <>
      {previous && <span className="ph-arrow-left size-3.5 max-lg:hidden" aria-hidden="true" />}
      {previous ? m.web_previous_d9e19d16() : m.web_next_13c0fe4a()}
      {!previous && <span className="ph-arrow-right size-3.5 max-lg:hidden" aria-hidden="true" />}
    </>
  );
  if (href === null) {
    return (
      <span
        aria-disabled="true"
        className={`${stepBase} border-border text-muted opacity-55 lg:text-base-content`}
      >
        {content}
      </span>
    );
  }
  return (
    <Link
      href={href}
      rel={previous ? "prev" : "next"}
      aria-label={previous ? m.default_previous_page_42b63909() : m.default_next_page_888c8aa5()}
      className={`${stepBase} ${focusRing} border-border text-base-content ${previous ? "" : "max-lg:border-transparent max-lg:bg-ink max-lg:text-ink-content dark:max-lg:bg-base-content dark:max-lg:text-base-100"} hover:border-base-content/25`}
    >
      {content}
    </Link>
  );
};

const numberBase =
  "rounded-full px-[11px] py-1.5 font-mono text-xs font-semibold leading-[15px] tabular-nums";

const PageNumbers = ({
  page,
  pages,
  baseUrl,
}: {
  readonly page: number;
  readonly pages: number;
  readonly baseUrl: string;
}): ReactElement => (
  <ol className="flex items-center gap-1 max-lg:hidden">
    {pageNumbers(page, pages, 4).map((item, index) =>
      item === "ellipsis" ? (
        <li key={`gap-${index}`} aria-hidden="true" className={`${numberBase} text-base-content`}>
          ···
        </li>
      ) : (
        <li key={item} className="flex">
          {item === page ? (
            <span
              aria-current="page"
              className={`${numberBase} bg-ink text-ink-content dark:bg-base-content dark:text-base-100`}
            >
              {item}
            </span>
          ) : (
            <Link
              href={pageHref(baseUrl, item)}
              aria-label={m.default_page_page_of_total_22f2d748({
                page: String(item),
                total: String(pages),
              })}
              className={`${numberBase} ${focusRing} text-base-content hover:bg-base-content/[0.06]`}
            >
              {item}
            </Link>
          )}
        </li>
      ),
    )}
  </ol>
);

const Pages = ({ locale, view }: ViewProps): ReactElement => {
  const { page } = view.params;
  const baseUrl = pathOf(locale, view, { ...view.params, page: 1 });
  const previousUrl = page === 2 ? baseUrl : pageHref(baseUrl, page - 1);
  return (
    <nav
      aria-label={m.default_pagination_35136847()}
      className="flex items-center gap-2 max-lg:w-full"
    >
      <PageStep direction="previous" href={page > 1 ? previousUrl : null} />
      <PageNumbers page={page} pages={view.pages} baseUrl={baseUrl} />
      <PageStep direction="next" href={page < view.pages ? pageHref(baseUrl, page + 1) : null} />
    </nav>
  );
};

const showingText = (view: RankingsView, version: string): string => {
  const { page } = view.params;
  const range = {
    first: formatInteger((page - 1) * PAGE_SIZE + 1),
    last: formatInteger(Math.min(page * PAGE_SIZE, view.total)),
    total: formatInteger(view.total),
  };
  return view.pages <= 1
    ? m.web_showing_first_to_last_of_total_f4d21dc5(range)
    : m.web_showing_first_to_last_of_total_99e66f82({
        ...range,
        page: formatInteger(page),
        pages: formatInteger(view.pages),
        version,
      });
};

const hasActiveFilter = ({ params, defaultCategory }: RankingsView): boolean =>
  params.search !== "" || params.grade !== null || params.category !== defaultCategory;

/** The table of the ranked websites. Its column headers sort the list. */
export const Results = ({
  locale,
  view,
  methodologyVersion,
}: ViewProps & { readonly methodologyVersion: string }): ReactElement => {
  if (view.rows.length === 0) {
    return <EmptyResults locale={locale} view={view} />;
  }
  const headers = tableHeaders(locale, view);
  // A site with its own category, as WebMCP Audit, shows that category next to the overall score.
  const lead = headers.categories.find(({ slug }) => slug === view.defaultCategory);
  const table = {
    id: "rankings-table",
    caption: m.web_ranked_websites_446217d2(),
    rows: tableRows(locale, view, lead === undefined ? headers.categories : [lead]),
    footer: (
      <div className="flex flex-col items-center gap-3 lg:flex-row lg:justify-between">
        <p
          className="text-xs leading-4 tabular-nums text-muted max-lg:w-full lg:text-[13px] lg:leading-[18px]"
          role="status"
        >
          {showingText(view, methodologyVersion)}
        </p>
        {view.pages > 1 && <Pages locale={locale} view={view} />}
      </div>
    ),
  };
  return (
    <>
      {hasActiveFilter(view) && (
        <Link
          href={allWebsitesPath(locale, view, view.defaultCategory)}
          className={`mb-3 inline-flex min-h-11 items-center text-[13px] font-semibold leading-4 text-primary underline-offset-4 hover:underline lg:min-h-0 ${focusRing}`}
        >
          {m.web_show_all_websites_6bb2d131()}
        </Link>
      )}
      {lead === undefined ? (
        <RankingTable {...table} {...headers} />
      ) : (
        <CategoryRankingTable
          {...table}
          {...headers}
          score={{ ...headers.score, label: m.web_overall_6686db28() }}
          category={lead}
        />
      )}
    </>
  );
};
