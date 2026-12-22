import { m } from "@isagentready/i18n";
import type { CategoryPair, CompareResult } from "@isagentready/rankings-page/compare-model";
import type { ReactElement } from "react";
import { cx } from "../scan/cx.ts";
import { categoryStep, categorySummary, missingPill } from "./category-summary.ts";
import { Checkpoints } from "./checkpoints.tsx";
import { points } from "./outcome.ts";
import { Bar, Difference, LABEL, SiteLegend } from "./parts.tsx";
import { LegacyRadar } from "./radar.tsx";
import { categoryBar } from "./tones.ts";

const OTHER = "bg-base-content/35";

const ScoreBar = ({
  domain,
  score,
  tone,
}: {
  readonly domain: string;
  readonly score: number | null;
  readonly tone: string;
}): ReactElement => (
  <p className="flex items-center gap-[10px]">
    <span className="sr-only">{domain}</span>
    <Bar score={score ?? 0} tone={tone} className="min-w-0 grow" />
    <span
      className={cx(
        "w-11 shrink-0 whitespace-nowrap text-right font-mono text-xs font-bold leading-[14px]",
        score === null ? "text-muted" : "text-base-content",
      )}
    >
      {score ?? m.web_n_a_6ceeba9b()}
    </span>
  </p>
);

const CategoryCard = ({
  pair,
  view,
  index,
}: {
  readonly pair: CategoryPair;
  readonly view: CompareResult;
  readonly index: number;
}): ReactElement => {
  const step = categoryStep(pair);
  return (
    <details className="group rounded-[20px] border border-border bg-base-200" open={index === 0}>
      <summary className="grid cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-[14px] gap-y-4 rounded-[20px] px-5 py-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring lg:flex lg:gap-5 lg:px-6 [&::-webkit-details-marker]:hidden">
        <span
          className={cx(
            "flex size-[38px] shrink-0 items-center justify-center rounded-[11px] font-display text-[15px] font-extrabold leading-5 text-primary-content max-lg:self-start",
            categoryBar(pair.id),
          )}
          aria-hidden="true"
        >
          {String(index + 1).padStart(2, "0")}
        </span>
        <div className="flex min-w-0 flex-col gap-1 lg:w-[330px] lg:shrink-0">
          <div className="flex flex-wrap items-center gap-x-[10px] gap-y-1">
            <h3 className="font-body text-lg font-bold leading-[22px] tracking-normal text-base-content">
              {pair.label}
            </h3>
            {step !== null && (
              <span
                className={cx(
                  LABEL,
                  "rounded-full bg-base-300 px-2 py-[3px] font-medium !leading-[13px] text-base-content",
                )}
              >
                {step}
              </span>
            )}
          </div>
          <p className="text-xs leading-4 text-muted">{categorySummary(pair, view)}</p>
        </div>
        <div className="flex min-w-0 flex-col gap-[7px] max-lg:order-last max-lg:col-span-3 lg:grow">
          <ScoreBar domain={view.a.domain} score={pair.a} tone={categoryBar(pair.id)} />
          <ScoreBar domain={view.b.domain} score={pair.b} tone={OTHER} />
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 max-lg:self-start max-lg:pt-1 lg:gap-5">
          <div className="flex justify-end max-lg:hidden lg:w-[110px]">
            <Difference
              view={view}
              a={pair.a}
              b={pair.b}
              none={missingPill(pair, view)}
              format={String}
              className="!text-[11px] !leading-[14px]"
            />
          </div>
          <span
            className="ph-caret-down-bold mx-0.5 size-3 shrink-0 text-base-content transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </div>
      </summary>
      <div className="-mt-1 px-4 pb-5 lg:px-6">
        <Checkpoints pair={pair} view={view} />
      </div>
    </details>
  );
};

/** The category scores of both sites, and the checkpoints behind them. */
export const Categories = ({ view }: { readonly view: CompareResult }): ReactElement => {
  const count = Math.abs(points(view.a) - points(view.b));
  // The legend shows no color of a category without a bar.
  const bars = view.categories.filter((pair) => (pair.a ?? 0) > 0);
  const hasOther = view.categories.some((pair) => (pair.b ?? 0) > 0);
  return (
    <section
      id="compare-results"
      aria-labelledby="compare-results-title"
      className="mt-6 flex flex-col gap-4 lg:mt-10"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <h2
          id="compare-results-title"
          className="font-display text-[28px] font-extrabold leading-[1.05] tracking-[-0.025em] text-base-content lg:mt-[10px] lg:text-[36px]"
        >
          {count === 0
            ? m.web_where_the_points_come_from_c6a356e4()
            : m.web_where_the_count_point_comes_from_8fb96ed2({ count })}
        </h2>
        <SiteLegend
          view={view}
          tones={[[...new Set(bars.map((pair) => categoryBar(pair.id)))], hasOther ? [OTHER] : []]}
        />
      </div>
      <LegacyRadar view={view} />
      <div className="flex flex-col gap-3">
        {view.categories.map((pair, index) => (
          <CategoryCard key={pair.id} pair={pair} view={view} index={index} />
        ))}
      </div>
    </section>
  );
};
