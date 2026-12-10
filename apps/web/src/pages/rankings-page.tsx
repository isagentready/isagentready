/**
 * The rankings pages: `/:locale/rankings` and `/:locale/rankings/:industry`.
 * A port of `RankingsLive` and its template.
 *
 * The server renders each state as complete HTML. Each filter, sort and page
 * is a link or a GET form, so the page works without JavaScript. With
 * JavaScript, the form navigates on the client: a select applies at once,
 * the search applies 300 ms after the last key, and the focus moves to the
 * results after each change except a search.
 *
 * The view model of the API Worker gives every label, category, grade band
 * and number. Domains are text from scanned sites; React renders them as
 * text.
 */
import { isPastEnd } from "./rankings-route.ts";
import {
  type FormView,
  parseSortChoice,
  sameFilters,
  sortChoice,
  sortChoiceValue,
} from "./rankings-sort.ts";
import { formFilter, tableHeaders, tableRows } from "./rankings-table.ts";
import { RankingLists, RebuildNotice, UnrankedPage } from "./unranked-page.tsx";
import { m } from "@isagentready/i18n";
import type { RankingsView } from "@isagentready/rankings-page/model";
import {
  PAGE_SIZE,
  type RankingsParams,
  type SortId,
  normalizeSearch,
  rankingsPath,
  withFilter,
} from "@isagentready/rankings-page/params";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { Pagination } from "@isagentready/ui/atoms/pagination";
import { PillNav } from "@isagentready/ui/atoms/pill-nav";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import { EmptyState } from "@isagentready/ui/features/empty-state";
import { RankingTable } from "@isagentready/ui/features/ranking-table";
import { FormSelect } from "@isagentready/ui/forms/form-select";
import { SearchInput } from "@isagentready/ui/forms/search-input";
import { formatInteger } from "@isagentready/ui/helpers";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import type { RankingsLoad } from "../server/rankings-request.ts";
import { type PageContext, shellSite } from "../shell/context.ts";
import { PageFooter } from "../shell/page-layout.tsx";

const industryIcons: Readonly<Record<string, string>> = {
  culture: "ph-palette-duotone",
  "e-commerce": "ph-storefront-duotone",
  education: "ph-graduation-cap-duotone",
  energy: "ph-lightning-duotone",
  entertainment: "ph-film-strip-duotone",
  finance: "ph-bank-duotone",
  food: "ph-fork-knife-duotone",
  government: "ph-buildings-duotone",
  health: "ph-heartbeat-duotone",
  insurance: "ph-shield-check-duotone",
  jobs: "ph-briefcase-duotone",
  logistics: "ph-truck-duotone",
  news: "ph-newspaper-duotone",
  "real-estate": "ph-house-line-duotone",
  sports: "ph-trophy-duotone",
  tech: "ph-cpu-duotone",
  telecom: "ph-cell-signal-full-duotone",
  travel: "ph-airplane-duotone",
  utilities: "ph-wrench-duotone",
  weather: "ph-cloud-sun-duotone",
};

const sortLabels = (): Readonly<Record<SortId, string>> => ({
  score_desc: m.web_highest_score_3f4c8387(),
  score_asc: m.web_lowest_score_44df5053(),
  domain: m.web_a_z_domain_c50c08c7(),
  newest: m.web_most_recent_23b4b30b(),
});

/** The id of the results region. The focus moves here after a filter change. */
const RESULTS_ID = "rankings-results";
const SEARCH_ID = "rankings-search";
const SEARCH_DELAY_MS = 300;
const FORM_ID = "rankings-filter-form";

/** The locale path of a view of a given industry and filter params. */
const pathForIndustry = (
  locale: string,
  industrySlug: string | null,
  params: RankingsParams,
  defaultCategory: string | null,
): string => `/${locale}${rankingsPath(industrySlug, params, defaultCategory)}`;

/** The locale path of a view of the same scope. */
const pathOf = (locale: string, view: RankingsView, params: RankingsParams): string =>
  pathForIndustry(locale, view.industry?.slug ?? null, params, view.defaultCategory);

/** `showing_range/1`: the first and the last rank of the page. */
const showingRange = (view: RankingsView): string => {
  const first = (view.params.page - 1) * PAGE_SIZE + 1;
  const last = Math.min(view.params.page * PAGE_SIZE, view.total);
  return `${first}–${last}`;
};

/** A text field of the form data, or "". */
const formText = (data: FormData, key: string): string => {
  const value = data.get(key);
  return typeof value === "string" ? value : "";
};

const selectedIndustry = (raw: string, view: RankingsView): string | null => {
  if (raw === "" || raw === "all") {
    return null;
  }
  return view.industries.find((item) => item.slug === raw)?.slug ?? view.industry?.slug ?? null;
};

const selectedGrade = (raw: string): string | null => (raw === "" || raw === "all" ? null : raw);

/** The parameters and industry that the filter form gives: a filter change goes to page 1. */
const formState = (data: FormData, view: RankingsView): FormView => ({
  industry: selectedIndustry(formText(data, "industry"), view),
  params: formFilter(view.params, {
    search: normalizeSearch(formText(data, "search")),
    grade: selectedGrade(formText(data, "grade")),
    sort: parseSortChoice(formText(data, "sort")) ?? sortChoice(view.params),
  }),
});

/** A control of the filter form, by name. */
const control = (name: string): HTMLInputElement | HTMLSelectElement | null => {
  const element = document.getElementById(FORM_ID)?.querySelector(`[name="${name}"]`);
  return element instanceof HTMLInputElement || element instanceof HTMLSelectElement
    ? element
    : null;
};

const setControl = (name: string, value: string): void => {
  const element = control(name);
  if (element !== null) {
    element.value = value;
  }
};

/**
 * The client part of the filter form: apply a select at once and a search after a pause,
 * without a new page load. Without JavaScript, the submit button sends the form.
 *
 * The controls are uncontrolled, so React keeps the values that the visitor chose. Three rules
 * keep the form and the shown list equal:
 * - After each resolved navigation, the controls show the parameters of the shown view. The
 *   sync does not wait for a change of the parameters: when the back button overtakes a select
 *   change, the router shows the same view again, and the select must leave the value of the
 *   cancelled change.
 * - The search field keeps its text while a search waits for its pause: the visitor still types.
 * - Before the hydration, a change has no handler. The first effect applies a choice that the
 *   visitor made in that time. It replaces the history entry, because the browser can also
 *   restore a form value on a reload.
 */
const useFilterForm = (
  locale: string,
  view: RankingsView,
): {
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly submitNow: (form: HTMLFormElement | null) => void;
  readonly submitLater: (form: HTMLFormElement | null) => void;
} => {
  const navigate = useNavigate();
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // A select change is a step in the history, as a LiveView patch was. The search replaces the
  // entry while the visitor types, so the history holds no entry per pause.
  const go = (form: HTMLFormElement | null, replace: boolean): void => {
    if (form !== null) {
      const next = formState(new FormData(form), view);
      void navigate({
        href: pathForIndustry(locale, next.industry, next.params, view.defaultCategory),
        replace,
      });
    }
  };
  const stop = (): void => {
    clearTimeout(timer.current);
    timer.current = undefined;
  };
  useEffect(() => {
    // Cancel the search before the router restores the controls for this entry.
    const unsubscribe = router.history.subscribe(({ action }) => {
      if (action.type === "BACK" || action.type === "FORWARD" || action.type === "GO") {
        stop();
      }
    });
    return () => {
      unsubscribe();
      stop();
    };
  }, [router]);
  const checked = useRef(false);
  useEffect(() => {
    if (checked.current) {
      return;
    }
    checked.current = true;
    const form = document.getElementById(FORM_ID);
    if (
      form instanceof HTMLFormElement &&
      !sameFilters(formState(new FormData(form), view), {
        industry: view.industry?.slug ?? null,
        params: view.params,
      })
    ) {
      go(form, true);
    }
  });
  const [resolved, setResolved] = useState(0);
  useEffect(
    () => router.subscribe("onResolved", () => setResolved((count) => count + 1)),
    [router],
  );
  // The count of the last sync. The mount needs no sync: the controls start at the view.
  const synced = useRef(resolved);
  const { search, grade } = view.params;
  const sort = sortChoiceValue(sortChoice(view.params));
  const industrySlug = view.industry?.slug ?? "all";
  useEffect(() => {
    if (synced.current === resolved) {
      return;
    }
    synced.current = resolved;
    if (timer.current === undefined) {
      setControl("search", search);
    }
    setControl("industry", industrySlug);
    setControl("grade", grade ?? "all");
    setControl("sort", sort);
  }, [resolved, industrySlug, search, grade, sort]);
  return {
    onSubmit: (event) => {
      event.preventDefault();
      stop();
      go(event.currentTarget, false);
    },
    submitNow: (form) => {
      stop();
      go(form, false);
    },
    submitLater: (form) => {
      stop();
      timer.current = setTimeout(() => {
        timer.current = undefined;
        go(form, true);
      }, SEARCH_DELAY_MS);
    },
  };
};

/**
 * After a client navigation to another view, the focus moves to the results, so the visitor
 * hears the new list. A change in the filter form keeps the focus in the form (WCAG 3.2.2): the
 * visitor can go on with the next control.
 */
const useResultsFocus = (): void => {
  const search = useRouterState({ select: (state) => state.location.searchStr });
  // The query of the last view. An effect that runs again for the same query (the first render,
  // or the second run of React in strict mode) moves no focus.
  const shown = useRef(search);
  useEffect(() => {
    if (shown.current === search) {
      return;
    }
    shown.current = search;
    if (document.getElementById(FORM_ID)?.contains(document.activeElement) !== true) {
      document.getElementById(RESULTS_ID)?.focus();
    }
  }, [search]);
};

const Header = ({ view }: { readonly view: RankingsView }): ReactElement => (
  <div className="mb-6 sm:mb-8">
    <DisplayHeading level="h1" size="md" editorial>
      {view.industry === null
        ? m.web_website_readiness_rankings_406cd2db()
        : m.web_industry_readiness_rankings_339493f7({
            industry: view.industry.label,
          })}
    </DisplayHeading>
    <p className="mt-2 text-base-content/65 max-w-lg text-sm sm:text-base">
      {view.industry === null
        ? m.web_compare_the_headline_scores_of_websites_c1f04b09()
        : m.web_compare_headline_scores_for_websites_in_1a7dc13a({
            industry: view.industry.label,
          })}
    </p>
    {view.stats.total > 0 && (
      <p
        id="rankings-stats"
        className="mt-3 flex items-center gap-2 text-sm text-base-content/75 tabular-nums"
      >
        <span className="ph-chart-bar-duotone size-4 shrink-0 text-primary" aria-hidden="true" />
        <span>
          {m.web_total_websites_ranked_average_score_average_3626020f({
            total: formatInteger(view.stats.total),
            average: String(view.stats.average),
            ready: formatInteger(view.stats.green),
            minimum: String(view.stats.greenMinimum),
          })}
        </span>
      </p>
    )}
  </div>
);

/** The search field. With JavaScript, a search applies after a pause, as in Phoenix. */
const SearchField = ({
  view,
  onInput,
}: {
  readonly view: RankingsView;
  readonly onInput: (form: HTMLFormElement | null) => void;
}): ReactElement => (
  <SearchInput
    id={SEARCH_ID}
    name="search"
    value={view.params.search}
    maxLength={100}
    aria-label={m.default_search_domain_7a5f97e1()}
    placeholder={m.default_search_domain_7a5f97e1()}
    className="flex-1 min-w-0"
    onInput={(event) => onInput(event.currentTarget.form)}
  />
);

/**
 * The submit button of the filter form. Only a page without JavaScript shows it: there, a
 * change of a select does not apply until the visitor sends the form. With JavaScript, each
 * control applies itself, as in Phoenix, which has no button.
 */
const NoScriptSubmit = (): ReactElement => (
  <noscript>
    <Button type="submit" variant="primary" shape="pill" size="sm" className="shrink-0 min-h-11">
      {m.web_search_ee8672ab()}
    </Button>
  </noscript>
);

/**
 * The choices of the sort select. A category view orders by its category, so the select shows
 * that order as its first choice, with the label of the category.
 */
const sortOptions = (view: RankingsView): ReadonlyArray<readonly [string, string]> => {
  const sorts = Object.entries(sortLabels()).map(([id, label]): readonly [string, string] => [
    label,
    id,
  ]);
  const { category } = view.params;
  if (category === null) {
    return sorts;
  }
  const label = view.categories.find((item) => item.slug === category)?.label ?? category;
  return [[label, sortChoiceValue(sortChoice(view.params))], ...sorts];
};

/**
 * The industry, grade and sort selects. A change applies at once with JavaScript. A wide screen
 * hides the sort select: the column headers of the table sort there. The select stays in the
 * form, so a search keeps the sort.
 */
const FilterSelects = ({
  view,
  onChange,
}: {
  readonly view: RankingsView;
  readonly onChange: (form: HTMLFormElement | null) => void;
}): ReactElement => (
  <>
    <FormSelect
      id="industry-filter"
      name="industry"
      shape="pill"
      aria-label={m.default_filter_by_industry_affa0600()}
      options={[
        [m.web_all_industries_5d565f38(), "all"],
        ...view.industries.map((industry): readonly [string, string] => [
          industry.label,
          industry.slug,
        ]),
      ]}
      value={view.industry?.slug ?? "all"}
      className="shrink-0 lg:min-w-[10.5rem]"
      onChange={(event) => onChange(event.currentTarget.form)}
    />
    <FormSelect
      id="grade-filter"
      name="grade"
      shape="pill"
      aria-label={m.default_filter_by_grade_15856c39()}
      options={[
        [m.default_all_grades_ad6ccfc2(), "all"],
        ...view.grades.map((grade): readonly [string, string] => [grade.label, grade.id]),
      ]}
      value={view.params.grade ?? "all"}
      className="shrink-0 lg:min-w-[8rem]"
      onChange={(event) => onChange(event.currentTarget.form)}
    />
    <FormSelect
      id="rankings-sort"
      name="sort"
      shape="pill"
      aria-label={m.default_sort_b74f458b()}
      options={sortOptions(view)}
      value={sortChoiceValue(sortChoice(view.params))}
      className="shrink-0 lg:hidden"
      onChange={(event) => onChange(event.currentTarget.form)}
    />
  </>
);

/**
 * The category of the view as a form field, so a search keeps it. A view on the default
 * category needs no field; "all" on webmcpaudit.com leaves its default category.
 */
const CategoryField = ({ view }: { readonly view: RankingsView }): ReactElement | null => {
  if (view.params.category === view.defaultCategory) {
    return null;
  }
  return <input type="hidden" name="category" value={view.params.category ?? "all"} />;
};

const CategoryPills = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: RankingsView;
}): ReactElement => (
  <PillNav
    id="category-filter"
    label={m.default_filter_by_category_68d27c0e()}
    active={view.params.category ?? "all"}
    className="flex-wrap overflow-visible pr-1 [mask-image:none]"
    items={[
      { id: "all", label: m.default_all_be0bca06(), category: null },
      ...view.categories.map((category) => ({
        id: category.slug,
        label: category.label,
        category: category.slug,
      })),
    ].map((item) => ({
      id: item.id,
      label: item.label,
      href: pathOf(locale, view, withFilter(view.params, { category: item.category })),
    }))}
  />
);

const activeFilterCount = (view: RankingsView): number =>
  (view.industry !== null ? 1 : 0) +
  (view.params.grade !== null ? 1 : 0) +
  (view.params.sort !== "score_desc" ? 1 : 0) +
  (view.params.category !== view.defaultCategory ? 1 : 0);

/**
 * Without JavaScript the Filters button cannot open the selects, so a narrow screen shows the
 * selects and no button. The browser support of `scripting` is wide; an older browser shows the
 * button, and the server still applies the form.
 */
const NO_SCRIPT_HIDDEN = "[@media(scripting:none)]:hidden";
const NO_SCRIPT_CONTROLS =
  "max-lg:[@media(scripting:none)]:grid max-lg:[@media(scripting:none)]:grid-cols-1 sm:max-lg:[@media(scripting:none)]:grid-cols-3 max-lg:[@media(scripting:none)]:gap-2 sm:max-lg:[@media(scripting:none)]:gap-2.5";

const FILTER_CONTROLS_ID = "rankings-filter-controls";
const CATEGORY_CONTROLS_ID = "rankings-category-controls";

/**
 * The Filters button opens the selects and, when the site shows them, the category pills. Its
 * `aria-controls` names each of these parts.
 */
const MobileFiltersToggle = ({
  open,
  count,
  withPills,
  onToggle,
}: {
  readonly open: boolean;
  readonly count: number;
  readonly withPills: boolean;
  readonly onToggle: () => void;
}): ReactElement => (
  <Button
    id="rankings-filters-toggle"
    type="button"
    variant={open || count > 0 ? "primary" : "outline"}
    shape="pill"
    size="sm"
    aria-expanded={open}
    aria-controls={withPills ? `${FILTER_CONTROLS_ID} ${CATEGORY_CONTROLS_ID}` : FILTER_CONTROLS_ID}
    onClick={onToggle}
    className={`lg:hidden shrink-0 min-h-11 ${NO_SCRIPT_HIDDEN}`}
  >
    <span className="ph-sliders-horizontal size-4" aria-hidden="true" />
    <span>{m.web_filters_23a7b9ca()}</span>
    {count > 0 && (
      <span
        data-active-filter-count=""
        className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full text-xs font-semibold tabular-nums bg-current/15"
      >
        {count}
      </span>
    )}
  </Button>
);

/**
 * The category pills. A wide screen shows the table headers instead, so it shows the pills only
 * when no table shows: then the visitor can still change the category and keep the search.
 * Without JavaScript a narrow screen shows the pills, because the Filters button cannot open
 * them and the table hides its category headers below 1024 px.
 */
const NO_SCRIPT_PILLS = "max-lg:[@media(scripting:none)]:block";
const categoryPillsClass = (filtersOpen: boolean, hasTable: boolean): string => {
  const pills = "border-t border-base-content/6 pt-2.5";
  if (filtersOpen) {
    return hasTable ? `${pills} lg:hidden` : pills;
  }
  return hasTable
    ? `hidden ${pills} ${NO_SCRIPT_PILLS}`
    : `hidden lg:block ${pills} ${NO_SCRIPT_PILLS}`;
};

const filterAction = (locale: string, view: RankingsView): string =>
  `/${locale}/rankings${view.industry === null ? "" : `/${view.industry.slug}`}`;

const Filters = ({
  locale,
  view,
  site,
}: {
  readonly locale: string;
  readonly view: RankingsView;
  readonly site: "isagentready" | "webmcpaudit";
}): ReactElement => {
  const form = useFilterForm(locale, view);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const count = activeFilterCount(view);
  const withPills = site !== "webmcpaudit";
  return (
    <Card size="sm" surface="default" className="mb-4">
      <div className="flex flex-col gap-3">
        <form
          id={FORM_ID}
          role="search"
          method="get"
          action={filterAction(locale, view)}
          onSubmit={form.onSubmit}
          className="flex flex-col gap-2.5 lg:flex-row lg:items-center"
        >
          <CategoryField view={view} />
          <div className="flex items-center gap-2 lg:flex-1 lg:min-w-0">
            <SearchField view={view} onInput={form.submitLater} />
            <MobileFiltersToggle
              open={filtersOpen}
              count={count}
              withPills={withPills}
              onToggle={() => setFiltersOpen((current) => !current)}
            />
          </div>
          <div
            id={FILTER_CONTROLS_ID}
            className={
              filtersOpen
                ? "grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-2.5 lg:contents"
                : `hidden lg:contents ${NO_SCRIPT_CONTROLS}`
            }
          >
            <FilterSelects view={view} onChange={form.submitNow} />
          </div>
          <NoScriptSubmit />
        </form>
        {withPills && (
          <div
            id={CATEGORY_CONTROLS_ID}
            className={categoryPillsClass(filtersOpen, view.rows.length > 0)}
          >
            <CategoryPills locale={locale} view={view} />
          </div>
        )}
      </div>
    </Card>
  );
};

/**
 * No row matches the filters. With a search or a grade in a category, the first action removes
 * only the category: webmcpaudit.com shows no category pills, and a phone hides them. The second
 * action removes every filter.
 */
const FilterEmpty = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: RankingsView;
}): ReactElement => {
  const showAll = pathOf(
    locale,
    view,
    withFilter(view.params, { search: "", grade: null, category: null }),
  );
  const inCategory =
    view.params.category !== null && (view.params.search !== "" || view.params.grade !== null);
  return (
    <EmptyState
      editorial
      headingLevel="h2"
      icon="ph-magnifying-glass"
      title={m.web_no_websites_match_these_filters_d189e43b()}
      description={m.web_change_or_clear_the_filters_to_98cd3e7e()}
    >
      {inCategory ? (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-3">
          <Button
            variant="primary"
            shape="pill"
            href={pathOf(locale, view, withFilter(view.params, { category: null }))}
          >
            {m.web_show_all_categories_c9bd5947()}
          </Button>
          <TextLink href={showAll} variant="primary" size="sm" icon="ph-x-circle">
            {m.web_show_all_websites_6bb2d131()}
          </TextLink>
        </div>
      ) : (
        <Button variant="primary" shape="pill" href={showAll} className="mt-2">
          {m.web_show_all_websites_6bb2d131()}
        </Button>
      )}
    </EmptyState>
  );
};

/** The state of an empty list: page past the end, no filter matches, or no website is ranked yet. */
const EmptyResults = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: RankingsView;
}): ReactElement =>
  isPastEnd(view) ? (
    <EmptyState
      editorial
      headingLevel="h2"
      icon="ph-list-numbers"
      title={m.web_no_more_pages_9fee0f99()}
      description={m.web_this_page_is_past_the_end_b288f6b2()}
    >
      <Button
        variant="primary"
        shape="pill"
        href={pathOf(locale, view, { ...view.params, page: 1 })}
        className="mt-2"
      >
        {m.web_go_to_page_1_be1a0a5e()}
      </Button>
    </EmptyState>
  ) : view.params.search !== "" ||
    view.params.grade !== null ||
    (view.params.category !== null && view.stats.total > 0) ? (
    <FilterEmpty locale={locale} view={view} />
  ) : (
    <EmptyState
      editorial
      headingLevel="h2"
      icon="ph-trophy"
      title={m.default_no_rankings_yet_8b5285f9()}
      description={m.web_no_websites_have_been_scanned_yet_20511695()}
    >
      <Button variant="primary" shape="pill" href={`/${locale}/`} className="mt-2">
        {m.default_scan_a_website_1240d944()}
      </Button>
    </EmptyState>
  );

const hasActiveFilter = (view: RankingsView): boolean =>
  view.params.search !== "" ||
  view.params.grade !== null ||
  view.params.category !== view.defaultCategory;

/** The table of the ranked websites. Its column headers sort the list. */
const RankingTableView = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: RankingsView;
}): ReactElement => {
  const headers = tableHeaders(locale, view);
  return (
    <RankingTable
      id="rankings-table"
      caption={m.web_ranked_websites_446217d2()}
      website={headers.website}
      score={headers.score}
      scanned={headers.scanned}
      categories={headers.categories}
      rows={tableRows(locale, view, headers.categories)}
    />
  );
};

const RankingList = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: RankingsView;
}): ReactElement => (
  <>
    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
      <p className="text-sm text-base-content/65 tabular-nums" role="status">
        {m.default_showing_range_of_total_websites_3f6816de({
          range: showingRange(view),
          total: formatInteger(view.total),
        })}
      </p>
      {hasActiveFilter(view) && (
        <TextLink
          href={pathOf(
            locale,
            view,
            withFilter(view.params, { search: "", grade: null, category: view.defaultCategory }),
          )}
          variant="primary"
          size="sm"
          icon="ph-x-circle"
        >
          {m.web_show_all_websites_6bb2d131()}
        </TextLink>
      )}
    </div>
    <RankingTableView locale={locale} view={view} />
    <div className="mt-8 flex flex-col items-center gap-3">
      <Pagination
        page={view.params.page}
        totalPages={view.pages}
        baseUrl={pathOf(locale, view, { ...view.params, page: 1 })}
      />
      <p className="text-xs tabular-nums text-base-content/65">
        {m.default_page_page_of_total_22f2d748({
          page: String(view.params.page),
          total: String(view.pages),
        })}
      </p>
    </div>
  </>
);

const Results = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: RankingsView;
}): ReactElement =>
  view.rows.length === 0 ? (
    <EmptyResults locale={locale} view={view} />
  ) : (
    <RankingList locale={locale} view={view} />
  );

/** Collapsible industry links placed after results for discovery without extra Tab stops. */
const IndustryDirectory = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: RankingsView;
}): ReactElement => (
  <details className="group mt-10 rounded-2xl border border-base-content/8 bg-base-200/40 px-4 py-3">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-base-content/75 hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring rounded-lg [&::-webkit-details-marker]:hidden">
      <span className="inline-flex items-center gap-2">
        <span className="ph-squares-four-duotone size-4 text-primary" aria-hidden="true" />
        <span>{m.web_browse_by_industry_a8241144()}</span>
      </span>
      <span
        className="ph-caret-down size-4 text-base-content/65 transition-transform duration-200 group-open:rotate-180"
        aria-hidden="true"
      />
    </summary>
    <PillNav
      id="industry-nav"
      label={m.default_filter_by_industry_affa0600()}
      active={view.industry?.slug ?? "all"}
      className="mt-3"
      items={[
        {
          id: "all",
          label: m.web_all_industries_5d565f38(),
          icon: "ph-squares-four-duotone",
          href: `/${locale}/rankings`,
        },
        ...view.industries.map((industry) => ({
          id: industry.slug,
          label: industry.label,
          icon: industryIcons[industry.slug] ?? "ph-circle-duotone",
          href: `/${locale}/rankings/${industry.slug}`,
        })),
      ]}
    />
  </details>
);

/** The page of one rankings view. */
const RankingsPage = ({
  context,
  view,
  site,
}: {
  readonly context: PageContext;
  readonly view: RankingsView;
  readonly site: "isagentready" | "webmcpaudit";
}): ReactElement => {
  const { locale } = context;
  useResultsFocus();
  return (
    <>
      <section className="content-product px-4 sm:px-6 py-8 sm:py-12">
        <Header view={view} />
        <RankingLists locale={locale} current={view.industry === null ? "ranked" : "industry"} />
        <Filters locale={locale} view={view} site={site} />
        <RebuildNotice context={context} />
        <div id={RESULTS_ID} tabIndex={-1} className="outline-none">
          <Results locale={locale} view={view} />
        </div>
        <IndustryDirectory locale={locale} view={view} />
      </section>
      <PageFooter context={context} />
    </>
  );
};

/** The empty state for an unknown industry slug. */
const UnknownIndustryEmpty = ({ context }: { readonly context: PageContext }): ReactElement => {
  const { locale } = context;
  return (
    <>
      <section className="content-product px-4 sm:px-6 py-8 sm:py-12">
        <div className="mb-8 sm:mb-10">
          <DisplayHeading level="h1" size="md" editorial>
            {m.web_website_readiness_rankings_406cd2db()}
          </DisplayHeading>
        </div>
        <RankingLists locale={locale} current="industry" />
        <RebuildNotice context={context} />
        <EmptyState
          editorial
          headingLevel="h2"
          icon="ph-magnifying-glass"
          title={m.web_no_rankings_found_for_this_industry_414dca5e()}
          description={m.web_choose_another_industry_or_view_all_4fa031d7()}
        >
          <Button variant="primary" shape="pill" href={`/${locale}/rankings`} className="mt-2">
            {m.web_show_all_websites_6bb2d131()}
          </Button>
        </EmptyState>
      </section>
      <PageFooter context={context} />
    </>
  );
};

/** The state of a failed load: the alert of the template. */
const RankingsUnavailable = ({ context }: { readonly context: PageContext }): ReactElement => (
  <>
    <section className="content-product px-4 sm:px-6 py-8 sm:py-12">
      <AlertCard
        editorial
        headingLevel="h1"
        icon="ph-warning-bold"
        iconColor="error"
        title={m.default_could_not_load_rankings_02f9626a()}
        description={m.default_something_went_wrong_please_try_refreshing_f2830ace()}
      />
    </section>
    <PageFooter context={context} />
  </>
);

const isLoad = (value: unknown): value is RankingsLoad =>
  typeof value === "object" && value !== null && "kind" in value;

/** The component of a rankings route: the page, empty state, or alert of a failed load. */
export const RankingsRouteView = ({
  context,
  loaded,
}: {
  readonly context: PageContext;
  readonly loaded: unknown;
}): ReactElement | null => {
  if (!isLoad(loaded)) {
    return null;
  }
  switch (loaded.kind) {
    case "unranked":
      return <UnrankedPage context={context} view={loaded.view} />;
    case "not-found":
      return <UnknownIndustryEmpty context={context} />;
    case "view":
      return (
        <RankingsPage context={context} view={loaded.view} site={shellSite(context.shell).key} />
      );
    case "unavailable":
      return <RankingsUnavailable context={context} />;
    default: {
      const exhaustive: never = loaded;
      return exhaustive;
    }
  }
};
