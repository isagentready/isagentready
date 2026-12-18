/**
 * The filter form of the rankings: the search, the industry, the grade and the sort. The form
 * works without JavaScript: there, a submit button sends it.
 */
import { m } from "@isagentready/i18n";
import type { RankingsView } from "@isagentready/rankings-page/model";
import { type SortId, withFilter } from "@isagentready/rankings-page/params";
import { Link } from "@isagentready/ui/link";
import { useState, type ReactElement } from "react";
import { sortChoice, sortChoiceValue } from "../rankings-sort.ts";
import { useFilterForm, useSearchKey } from "./filter-form.ts";
import { FORM_ID, pathOf, SEARCH_ID } from "./view-path.ts";

type SubmitForm = (form: HTMLFormElement | null) => void;

const sortLabels = (): Readonly<Record<SortId, string>> => ({
  score_desc: m.web_highest_score_3f4c8387(),
  score_asc: m.web_lowest_score_44df5053(),
  domain: m.web_a_z_domain_c50c08c7(),
  newest: m.web_most_recent_23b4b30b(),
});

const field = [
  "flex items-center rounded-[12px] border border-[var(--field-border)] bg-base-200 text-base-content",
  "focus-within:outline-2 focus-within:-outline-offset-1 focus-within:outline-primary",
  "focus-within:shadow-[0_0_0_4px_oklch(from_var(--color-primary)_l_c_h/0.2)]",
].join(" ");

/** The search field. With JavaScript, a search applies after a pause, as in Phoenix. */
const SearchField = ({
  view,
  onInput,
}: {
  readonly view: RankingsView;
  readonly onInput: SubmitForm;
}): ReactElement => {
  useSearchKey();
  return (
    <div
      className={`${field} col-span-2 h-12 min-w-0 gap-[10px] px-[14px] lg:h-[46px] lg:w-[300px]`}
    >
      <span
        className="ph-magnifying-glass size-4 shrink-0 text-muted lg:size-[17px]"
        aria-hidden="true"
      />
      <input
        id={SEARCH_ID}
        name="search"
        type="search"
        defaultValue={view.params.search}
        maxLength={100}
        aria-label={m.default_search_domain_7a5f97e1()}
        aria-keyshortcuts="/"
        placeholder={m.default_search_domain_7a5f97e1()}
        className="h-full min-w-0 flex-1 bg-transparent text-[15px] leading-5 outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:appearance-none"
        onInput={(event) => onInput(event.currentTarget.form)}
      />
      <kbd
        className="shrink-0 rounded-[5px] border border-border px-[7px] py-[2px] font-mono text-[11px] font-medium leading-[14px] text-muted max-lg:hidden [@media(scripting:none)]:hidden"
        aria-hidden="true"
      >
        /
      </kbd>
    </div>
  );
};

/**
 * The submit button of the filter form. Only a page without JavaScript shows it: there, a
 * change of a select does not apply until the visitor sends the form. With JavaScript, each
 * control applies itself, as in Phoenix, which has no button.
 */
const NoScriptSubmit = (): ReactElement => (
  <noscript className="col-span-2">
    <button
      type="submit"
      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-bold leading-[18px] text-primary-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring lg:w-auto"
    >
      {m.web_search_ee8672ab()}
    </button>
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

const FilterSelect = ({
  id,
  name,
  label,
  phoneLabel,
  ariaLabel,
  value,
  options,
  className,
  onChange,
}: {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  /** The visible label on a phone, when the value alone does not explain the control. */
  readonly phoneLabel?: string | undefined;
  readonly ariaLabel: string;
  readonly value: string;
  readonly options: ReadonlyArray<readonly [string, string]>;
  readonly className: string;
  readonly onChange: SubmitForm;
}): ReactElement => (
  <label className={`${field} h-11 min-w-0 px-3 lg:h-[46px] lg:px-[14px] ${className}`}>
    <span className="mr-2 font-mono text-[10px] font-medium leading-3 tracking-[0.08em] uppercase text-muted max-lg:hidden">
      {label}
    </span>
    {phoneLabel !== undefined && (
      <span className="mr-1 text-[13px] font-semibold leading-4 lg:hidden">{phoneLabel}</span>
    )}
    <select
      id={id}
      name={name}
      defaultValue={value}
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.currentTarget.form)}
      className="h-full min-w-0 flex-1 cursor-pointer appearance-none truncate bg-transparent text-[13px] font-semibold leading-4 outline-none lg:text-sm lg:leading-[18px]"
    >
      {options.map(([optionLabel, optionValue]) => (
        <option key={optionValue} value={optionValue}>
          {optionLabel}
        </option>
      ))}
    </select>
    <span
      className="ph-caret-down-bold pointer-events-none mx-px size-[10px] shrink-0 lg:mx-[2px] lg:size-3 lg:text-muted"
      aria-hidden="true"
    />
  </label>
);

const FilterSelects = ({
  view,
  onChange,
}: {
  readonly view: RankingsView;
  readonly onChange: SubmitForm;
}): ReactElement => (
  <>
    <FilterSelect
      id="industry-filter"
      name="industry"
      label={m.default_industry_c7d9cec1()}
      ariaLabel={m.default_filter_by_industry_affa0600()}
      options={[
        [m.web_all_industries_5d565f38(), "all"],
        ...view.industries.map((industry): readonly [string, string] => [
          industry.label,
          industry.slug,
        ]),
      ]}
      value={view.industry?.slug ?? "all"}
      className="lg:w-[220px]"
      onChange={onChange}
    />
    <FilterSelect
      id="grade-filter"
      name="grade"
      label={m.web_grade_3f78665e()}
      ariaLabel={m.default_filter_by_grade_15856c39()}
      options={[
        [m.default_all_grades_ad6ccfc2(), "all"],
        ...view.grades.map((grade): readonly [string, string] => [grade.label, grade.id]),
      ]}
      value={view.params.grade ?? "all"}
      className="lg:w-[190px]"
      onChange={onChange}
    />
    <FilterSelect
      id="rankings-sort"
      name="sort"
      label={m.default_sort_b74f458b()}
      phoneLabel={`${m.default_sort_b74f458b()}:`}
      ariaLabel={m.default_sort_b74f458b()}
      options={sortOptions(view)}
      value={sortChoiceValue(sortChoice(view.params))}
      className="col-span-2 lg:w-[214px]"
      onChange={onChange}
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

const CATEGORY_CONTROLS_ID = "rankings-category-controls";

const pillTones = {
  active: "bg-ink text-ink-content dark:bg-base-content dark:text-base-100",
  rest: "border border-border bg-base-200 text-base-content hover:border-base-content/25",
} as const;

const CategoryPills = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: RankingsView;
}): ReactElement => {
  const active = view.params.category;
  return (
    <nav
      id="category-filter"
      aria-label={m.default_filter_by_category_68d27c0e()}
      className="flex flex-wrap gap-2"
    >
      {[{ slug: null, label: m.default_all_be0bca06() }, ...view.categories].map(
        ({ slug, label }) => (
          <Link
            key={slug ?? "all"}
            href={pathOf(locale, view, withFilter(view.params, { category: slug }))}
            aria-current={slug === active ? "page" : undefined}
            className={`relative inline-flex items-center rounded-full px-[14px] text-[13px] font-semibold leading-4 max-lg:min-h-11 lg:min-h-8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${pillTones[slug === active ? "active" : "rest"]}`}
          >
            {label}
          </Link>
        ),
      )}
    </nav>
  );
};

/**
 * The category pills. The column headers of the table sort on a category on a wide screen, so it
 * shows the pills only when no table shows: then the visitor can still change the category and
 * keep the search. A phone has no column headers: a button opens the pills there. Without
 * JavaScript the button cannot work, so a phone shows the pills and no button.
 */
const CategoryFilter = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: RankingsView;
}): ReactElement => {
  const [open, setOpen] = useState(false);
  const wide = view.rows.length > 0 ? "lg:hidden" : "lg:block";
  const phone = open ? "" : "max-lg:hidden max-lg:[@media(scripting:none)]:!block";
  return (
    <>
      <button
        id="rankings-filters-toggle"
        type="button"
        aria-expanded={open}
        aria-controls={CATEGORY_CONTROLS_ID}
        onClick={() => setOpen((current) => !current)}
        className={`${field} h-11 w-full justify-between px-3 text-[13px] font-semibold leading-4 focus-visible:outline-2 focus-visible:outline-focus-ring lg:hidden [@media(scripting:none)]:hidden`}
      >
        {m.default_filter_by_category_68d27c0e()}
        <span
          className={`ph-caret-down-bold mx-px size-[10px] shrink-0 ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>
      <div id={CATEGORY_CONTROLS_ID} className={`${phone} ${wide}`}>
        <CategoryPills locale={locale} view={view} />
      </div>
    </>
  );
};

const filterAction = (locale: string, view: RankingsView): string =>
  `/${locale}/rankings${view.industry === null ? "" : `/${view.industry.slug}`}`;

export const Filters = ({
  locale,
  view,
  withCategories,
}: {
  readonly locale: string;
  readonly view: RankingsView;
  /** webmcpaudit.com shows one category, so it has no category filter. */
  readonly withCategories: boolean;
}): ReactElement => {
  const form = useFilterForm(locale, view);
  return (
    <div className="flex flex-col gap-2 lg:gap-4">
      <form
        id={FORM_ID}
        role="search"
        method="get"
        action={filterAction(locale, view)}
        onSubmit={form.onSubmit}
        className="grid grid-cols-2 gap-2 lg:flex lg:items-center lg:gap-[10px]"
      >
        <CategoryField view={view} />
        <SearchField view={view} onInput={form.submitLater} />
        <FilterSelects view={view} onChange={form.submitNow} />
        <NoScriptSubmit />
      </form>
      {withCategories && <CategoryFilter locale={locale} view={view} />}
    </div>
  );
};
