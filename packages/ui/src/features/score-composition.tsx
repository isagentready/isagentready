import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { bandColor, categoryBarBg, type ScoreBand } from "../lib/helpers.tsx";

export type CompositionTone = "discovery" | "search" | "semantics" | "protocols" | "security";

export type CompositionCategory = {
  readonly id: string;
  readonly label: string;
  /** The second line, for example "Weight 35" or the reason why the category does not apply. */
  readonly note: string;
  /** The Phosphor icon of the category. */
  readonly icon: string;
  readonly tone: CompositionTone;
  /** The part of the score that the category holds, from 0 to 100. `null` when it does not count. */
  readonly share: number | null;
  /** The text of the share, for example "35 pts". */
  readonly shareText: string | null;
  readonly percentage: number | null;
  readonly grade: string | null;
  readonly band: ScoreBand | null;
  /** The points that the category loses, as text, for example "-4.5". `null` when it does not count. */
  readonly lost: string | null;
  /** True when the lost points are worth a color. */
  readonly losesPoints: boolean;
  /** The anchor of the category section. */
  readonly href?: string | undefined;
};

export type CompositionGroup = {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly categories: ReadonlyArray<CompositionCategory>;
};

export type ScoreCompositionProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  "className" | "children"
> & {
  readonly groups: ReadonlyArray<CompositionGroup>;
  /** The caption of the table, for screen readers. */
  readonly caption: string;
  readonly headers: {
    readonly category: string;
    readonly score: string;
    readonly lost: string;
  };
  /** The text of a category without a score, for example "n/a". */
  readonly notScored: string;
  readonly className?: string | undefined;
};

const iconColors: Readonly<Record<CompositionTone, string>> = {
  discovery: "text-[var(--color-cat-discovery)]",
  search: "text-[var(--color-cat-search)]",
  semantics: "text-[var(--color-cat-semantics)]",
  protocols: "text-[var(--color-cat-protocols)]",
  security: "text-[var(--color-cat-security)]",
};

const bandBar: Readonly<Record<ScoreBand, string>> = {
  green: "bg-success",
  orange: "bg-warning",
  red: "bg-error",
};

const sumShares = (categories: ReadonlyArray<CompositionCategory>): number =>
  categories.reduce((sum, category) => sum + (category.share ?? 0), 0);

/**
 * One bar of 100 points. Each group has the width of the shares of its
 * categories, and each category fills with its percentage. The table below
 * holds the same values, so the bar is hidden from assistive technology.
 */
const Bar = ({ groups }: { readonly groups: ReadonlyArray<CompositionGroup> }): ReactElement => {
  const counted = groups.filter((group) => sumShares(group.categories) > 0);
  return (
    <div className="flex gap-2" aria-hidden="true" data-composition-bar="">
      {counted.map((group) => {
        const width = sumShares(group.categories);
        const categories = group.categories.filter((category) => (category.share ?? 0) > 0);
        return (
          <div key={group.id} className="min-w-0" style={{ width: `${width}%` }}>
            <p className="mb-1.5 flex items-center gap-1 truncate text-xs font-semibold uppercase tracking-wide text-base-content/65">
              <span className={cx(group.icon, "size-3.5 shrink-0")} />
              {group.label}
            </p>
            <div className="flex h-5 gap-1">
              {categories.map((category) => (
                <div
                  key={category.id}
                  className="relative h-full overflow-hidden rounded-md bg-base-content/[0.07]"
                  style={{ width: `${((category.share ?? 0) / width) * 100}%` }}
                >
                  <div
                    className={cx("h-full", categoryBarBg(category.tone))}
                    style={{ width: `${category.percentage ?? 0}%` }}
                  />
                </div>
              ))}
            </div>
            <div className="mt-1.5 flex gap-1 text-xs text-base-content/65">
              {categories.map((category) => (
                <span
                  key={category.id}
                  className="truncate"
                  style={{ width: `${((category.share ?? 0) / width) * 100}%` }}
                >
                  {category.shareText}
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
};

const ScoreCell = ({
  category,
  scoreHeader,
  notScored,
}: {
  readonly category: CompositionCategory;
  readonly scoreHeader: string;
  readonly notScored: string;
}): ReactElement => (
  <td className="block sm:table-cell sm:w-[40%] sm:py-3 sm:pr-3 sm:align-middle">
    {category.percentage !== null ? (
      <span className="flex items-center gap-3">
        <span
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-base-content/[0.08]"
          aria-hidden="true"
        >
          <span
            className={cx(
              "block h-full rounded-full",
              category.band === null ? "bg-base-content/40" : bandBar[category.band],
            )}
            style={{ width: `${category.percentage}%` }}
          />
        </span>
        <span
          className={cx(
            "text-score shrink-0 whitespace-nowrap text-right font-bold tabular-nums",
            category.band !== null && bandColor(category.band),
          )}
        >
          {category.percentage}
          <span className="text-xs font-normal text-base-content/65">/100</span>
          {category.grade !== null && (
            <span className="ml-1.5 text-xs">{`· ${category.grade}`}</span>
          )}
        </span>
      </span>
    ) : (
      <span className="flex items-center justify-between text-xs sm:block sm:text-right">
        <span className="text-base-content/65 sm:hidden">{scoreHeader}</span>
        <span>{notScored}</span>
      </span>
    )}
  </td>
);

const LostCell = ({
  category,
  lostHeader,
}: {
  readonly category: CompositionCategory;
  readonly lostHeader: string;
}): ReactElement => (
  <td
    className={cx(
      "text-xs tabular-nums sm:table-cell sm:w-24 sm:py-3 sm:text-right sm:align-middle",
      category.lost === null ? "hidden" : "block",
    )}
  >
    {category.lost === null ? null : (
      <span className="flex items-center justify-between gap-2 sm:inline">
        <span className="text-base-content/65 sm:hidden">{lostHeader}</span>
        <span
          className={cx(
            "tabular-nums whitespace-nowrap",
            category.losesPoints ? "text-error" : "text-base-content/65",
          )}
        >
          {category.lost}
        </span>
      </span>
    )}
  </td>
);

const Row = ({
  category,
  headers,
  notScored,
}: {
  readonly category: CompositionCategory;
  readonly headers: ScoreCompositionProps["headers"];
  readonly notScored: string;
}): ReactElement => {
  const scored = category.percentage !== null;
  const name = (
    <span className="min-w-0">
      <span className="block font-semibold">{category.label}</span>
      <span className="block text-xs font-normal text-base-content/65">{category.note}</span>
    </span>
  );
  return (
    <tr
      data-composition-category={category.id}
      className={cx(
        "grid grid-cols-1 gap-2 py-3.5 sm:table-row",
        !scored && "text-base-content/65",
      )}
    >
      <th scope="row" className="block text-left font-normal sm:table-cell sm:py-3 sm:pr-3">
        <span className="flex items-start gap-2.5 sm:items-center">
          <span
            className={cx(
              category.icon,
              "mt-0.5 size-5 shrink-0 sm:mt-0",
              iconColors[category.tone],
            )}
            aria-hidden="true"
          />
          {category.href === undefined ? (
            name
          ) : (
            <a
              href={category.href}
              className="min-w-0 rounded-md hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              {name}
            </a>
          )}
        </span>
      </th>
      <ScoreCell category={category} scoreHeader={headers.score} notScored={notScored} />
      <LostCell category={category} lostHeader={headers.lost} />
    </tr>
  );
};

/**
 * How the headline score is built: a bar of 100 points grouped by step, and a
 * table with the score, the grade and the lost points of each category.
 */
export const ScoreComposition = ({
  groups,
  caption,
  headers,
  notScored,
  className,
  ...rest
}: ScoreCompositionProps): ReactElement => (
  <div data-score-composition="" className={cx("space-y-3", className)} {...rest}>
    <Bar groups={groups} />
    <table className="block w-full text-sm sm:table">
      <caption className="sr-only">{caption}</caption>
      <thead className="sr-only sm:not-sr-only sm:table-header-group">
        <tr className="border-b border-base-content/10 text-xs font-semibold uppercase tracking-wide text-base-content/65">
          <th scope="col" className="pb-2 pr-3 text-left font-semibold">
            {headers.category}
          </th>
          <th scope="col" className="pb-2 pr-3 text-right font-semibold">
            {headers.score}
          </th>
          <th scope="col" className="pb-2 text-right font-semibold whitespace-nowrap">
            {headers.lost}
          </th>
        </tr>
      </thead>
      {groups.map((group) => (
        <tbody
          key={group.id}
          className="block divide-y divide-base-content/[0.06] sm:table-row-group"
        >
          <tr className="block sm:table-row">
            <th
              scope="rowgroup"
              colSpan={3}
              className="block pt-4 pb-1 text-left text-xs font-semibold uppercase tracking-wide text-base-content/65 sm:table-cell sm:pt-3 sm:pb-1"
            >
              {group.label}
            </th>
          </tr>
          {group.categories.map((category) => (
            <Row key={category.id} category={category} headers={headers} notScored={notScored} />
          ))}
        </tbody>
      ))}
    </table>
  </div>
);
