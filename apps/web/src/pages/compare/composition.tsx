import { m } from "@isagentready/i18n";
import type { CompareResult, CompositionCategory } from "@isagentready/rankings-page/compare-model";
import { formatInteger } from "@isagentready/ui/helpers";
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";
import { cx } from "../scan/cx.ts";
import { points, reportPath, scoreLead } from "./outcome.ts";
import { FOCUS } from "./parts.tsx";
import { type Composition, compositionsOf, reweightNotes, scoreParts } from "./score-parts.ts";
import { categoryTones } from "./tones.ts";

const CompositionBar = ({
  composition,
  base,
}: {
  readonly composition: Composition;
  readonly base: string;
}): ReactElement => {
  const parts = scoreParts(composition.categories).filter((part) => part.exact > 0);
  const rest = 100 - parts.reduce((sum, part) => sum + part.exact, 0);
  return (
    <div className="min-w-0 lg:grow">
      <p className="sr-only">
        {parts.map((part) => `${part.label}: ${String(part.shown)}`).join(", ")}
      </p>
      {/* The category links below the bars are the same links for a keyboard and a screen reader. */}
      <div className="flex h-[34px] gap-[3px] overflow-hidden rounded-[6px]" aria-hidden="true">
        {parts.map((part) => (
          <a
            key={part.id}
            href={`${base}#cat-${part.id}`}
            tabIndex={-1}
            title={part.label}
            className={cx(
              "flex min-w-0 items-center overflow-hidden pl-1.5 font-mono text-xs font-bold leading-4 text-primary-content hover:brightness-110 lg:pl-[10px]",
              categoryTones[part.id].bar,
            )}
            style={{ flexGrow: part.exact, flexBasis: 0 }}
          >
            <span className={cx(part.shown < 5 && "max-lg:hidden", part.shown < 3 && "hidden")}>
              {part.shown}
            </span>
          </a>
        ))}
        {rest > 0.05 && <span className="bg-base-300" style={{ flexGrow: rest, flexBasis: 0 }} />}
      </div>
    </div>
  );
};

const SiteRow = ({
  composition,
  locale,
}: {
  readonly composition: Composition;
  readonly locale: string;
}): ReactElement => {
  const { side } = composition;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-3 lg:flex">
      <div className="flex min-w-0 flex-col gap-0.5 lg:w-[180px] lg:shrink-0">
        <p
          className="truncate text-[15px] font-bold leading-[18px] text-base-content"
          title={side.domain}
        >
          {side.domain}
        </p>
        {side.grade !== null && (
          <p className="text-xs leading-4 text-muted">
            {side.position === undefined
              ? m.web_grade_grade_8a4e1938({ grade: side.grade })
              : m.web_grade_grade_rank_rank_of_total_0bea34da({
                  grade: side.grade,
                  rank: formatInteger(side.position.rank),
                  total: formatInteger(side.position.total),
                })}
          </p>
        )}
      </div>
      <div className="max-lg:order-3 max-lg:col-span-2 lg:contents">
        <CompositionBar composition={composition} base={reportPath(locale, side)} />
      </div>
      <p className="text-right font-display text-[28px] font-extrabold leading-7 text-base-content lg:w-16 lg:shrink-0">
        {points(side)}
      </p>
    </div>
  );
};

const CategoryLegend = ({
  categories,
}: {
  readonly categories: ReadonlyArray<CompositionCategory>;
}): ReactElement => (
  <ul className="flex shrink-0 flex-wrap gap-x-4 gap-y-2">
    {categories.map((category) => (
      <li key={category.id} className="flex items-center gap-1.5">
        <span
          className={cx("size-2 rounded-full", categoryTones[category.id].bar)}
          aria-hidden="true"
        />
        <span className="text-xs font-semibold leading-4 text-base-content">{category.label}</span>
      </li>
    ))}
  </ul>
);

const stateSuffix: Readonly<Record<CompositionCategory["state"], () => string>> = {
  scored: () => "",
  not_applicable: () => ` (${m.web_n_a_6ceeba9b()})`,
  unavailable: () => ` (${m.web_n_a_6ceeba9b()})`,
};

/** The links of one site: its compared scan and each category in it. */
const SnapshotLinks = ({
  composition,
  locale,
}: {
  readonly composition: Composition;
  readonly locale: string;
}): ReactElement => {
  const { side, categories } = composition;
  const base = reportPath(locale, side);
  return (
    <div className="flex min-w-0 flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
      <div className="flex min-w-0 flex-col text-[13px] leading-[18px] max-lg:gap-1 lg:w-[200px] lg:shrink-0">
        <p className="truncate font-bold text-base-content" title={side.domain}>
          {side.domain}
        </p>
        <Link
          href={base}
          aria-label={`${side.domain}: ${m.web_view_the_full_report_ae558c00()}`}
          className={cx(
            "w-fit rounded font-semibold text-primary underline-offset-[3px] hover:underline max-lg:py-1",
            FOCUS,
          )}
        >
          {m.web_view_the_full_report_ae558c00()}
        </Link>
      </div>
      <ul className="flex shrink-0 flex-wrap gap-x-1.5 gap-y-2.5">
        {categories.map((category) => (
          <li key={category.id}>
            <Link
              href={`${base}#cat-${category.id}`}
              aria-label={`${side.domain}: ${category.label}${stateSuffix[category.state]()}`}
              className={cx(
                "relative flex justify-center whitespace-nowrap rounded-full border px-2 py-1 text-xs font-medium leading-4 after:absolute after:inset-x-0 after:-inset-y-[11px] hover:bg-base-content/5 max-lg:py-2.5 max-lg:after:-inset-y-[5px]",
                FOCUS,
                categoryTones[category.id].pill,
                category.state !== "scored" && "text-muted",
              )}
            >
              {`${category.label}${stateSuffix[category.state]()}`}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
};

const differenceText = (view: CompareResult): string => {
  const [low = 0, high = 0] = [points(view.a), points(view.b)].toSorted((a, b) => a - b);
  return m.web_difference_high_low_difference_ac8cc3dd({
    high: String(high),
    low: String(low),
    difference: String(high - low),
  });
};

/** How the categories add up to the score of each site. */
export const CompositionSection = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: CompareResult;
}): ReactElement | null => {
  const compositions = compositionsOf(view);
  const [first] = compositions;
  if (first === undefined) return null;
  const notes = compositions.flatMap((composition) => reweightNotes(composition, locale));
  return (
    <section
      id="compare-composition"
      aria-labelledby="compare-composition-title"
      className="flex flex-col gap-[22px] rounded-[24px] border border-border bg-base-200 px-5 py-6 lg:px-8 lg:py-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <h2
          id="compare-composition-title"
          className="font-body text-sm font-semibold leading-[18px] tracking-normal text-base-content"
        >
          {scoreLead(view) === "tie"
            ? m.web_the_100_point_composition_bfe72dec()
            : m.web_why_the_scores_differ_the_100_270daa48()}
        </h2>
        <p className="font-mono text-[11px] uppercase leading-[14px] tracking-[0.04em] text-muted">
          {differenceText(view)}
        </p>
      </div>
      {compositions.map((composition) => (
        <SiteRow key={composition.side.domain} composition={composition} locale={locale} />
      ))}
      <div className="flex flex-col gap-4 border-t border-border pt-[14px] lg:flex-row lg:items-start lg:gap-6">
        <div className="min-w-0 flex-1 space-y-2 text-sm leading-[21px] text-base-content [overflow-wrap:anywhere]">
          {notes.length === 0 ? (
            <p>{m.web_each_number_is_the_rounded_number_d29342a0()}</p>
          ) : (
            notes.map((note) => (
              <p key={note.key}>
                <strong className="font-bold">{note.lead}</strong> {note.text}
              </p>
            ))
          )}
        </div>
        <CategoryLegend categories={first.categories} />
      </div>
      <div className="flex flex-col gap-5 border-t border-border pt-4 lg:gap-3.5">
        <p className="text-xs leading-4 text-muted">
          {m.web_each_category_segment_opens_that_category_a9ac660f()}
        </p>
        {compositions.map((composition) => (
          <SnapshotLinks key={composition.side.domain} composition={composition} locale={locale} />
        ))}
      </div>
    </section>
  );
};
