import type { HTMLAttributes, MouseEvent, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { bandColor, categoryBarBg, type CategoryTone, type ScoreBand } from "../lib/helpers.tsx";

export type CompositionCategory = {
  readonly id: string;
  readonly label: string;
  /** The second line, for example "Weight 35" or the reason why the category does not apply. */
  readonly note: string;
  /** The Phosphor icon of the category. */
  readonly icon: string;
  readonly tone: CategoryTone;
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
  /**
   * Called with the `href` of a category link before the browser follows it.
   * Return `true` to stop the browser: the caller then moves to the target itself.
   */
  readonly onFollow?: ((href: string) => boolean) | undefined;
  readonly className?: string | undefined;
};

const iconColors: Readonly<Record<CategoryTone, string>> = {
  discovery: "text-[var(--color-cat-discovery)]",
  search: "text-[var(--color-cat-search)]",
  semantics: "text-[var(--color-cat-semantics)]",
  protocols: "text-[var(--color-cat-protocols)]",
  security: "text-[var(--color-cat-security)]",
};

/** A step icon. The icon plugin keeps it visible in a forced colors mode. */
const stepIcon = "size-3.5 shrink-0";

const bandBar: Readonly<Record<ScoreBand, string>> = {
  green: "bg-success",
  orange: "bg-warning",
  red: "bg-error",
};

/**
 * A click handler for an anchor link that the caller can take over. A
 * modified click (a new tab or window) stays with the browser.
 */
const followHandler =
  (href: string, onFollow: ((href: string) => boolean) | undefined) =>
  (event: MouseEvent<HTMLAnchorElement>): void => {
    const modified =
      event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (!modified && onFollow?.(href) === true) event.preventDefault();
  };

const sumShares = (categories: ReadonlyArray<CompositionCategory>): number =>
  categories.reduce((sum, category) => sum + (category.share ?? 0), 0);

/** The points that a category earns: its percentage of the share that it holds. */
const earnedPoints = (category: CompositionCategory): number | null =>
  category.percentage === null || category.share === null
    ? null
    : Math.round((category.percentage * category.share) / 100);

/**
 * One bar of 100 points. Each group has the width of the shares of its
 * categories, and each category fills with its percentage. The table below
 * holds the same values, so the bar is hidden from assistive technology.
 */
const Bar = ({ groups }: { readonly groups: ReadonlyArray<CompositionGroup> }): ReactElement => {
  const counted = groups.filter((group) => sumShares(group.categories) > 0);
  return (
    <div className="flex gap-1.5" aria-hidden="true" data-composition-bar="">
      {counted.map((group) => {
        const width = sumShares(group.categories);
        const categories = group.categories.filter((category) => (category.share ?? 0) > 0);
        return (
          <div key={group.id} className="min-w-0" style={{ width: `${width}%` }}>
            {/*
              One line of fixed height. A label that does not fit next to the
              icon wraps to a second line, and the overflow hides it. A narrow
              group thus shows its icon only, never a cut label. The table
              below names each icon.
            */}
            <p
              data-composition-step=""
              className="mb-1.5 flex h-4 flex-wrap content-start items-center gap-x-1 overflow-hidden text-xs leading-4 font-semibold uppercase tracking-wide text-muted"
            >
              <span className={cx(group.icon, stepIcon)} />
              <span data-composition-step-label="" className="whitespace-nowrap">
                {group.label}
              </span>
            </p>
            <div className="flex h-9 gap-1">
              {categories.map((category) => (
                <div
                  key={category.id}
                  className="relative h-full overflow-hidden rounded-[8px] bg-base-300"
                  style={{ width: `${((category.share ?? 0) / width) * 100}%` }}
                >
                  <div
                    className={cx(
                      "flex h-full items-center overflow-hidden rounded-[8px] pl-2.5",
                      categoryBarBg(category.tone),
                    )}
                    style={{ width: `${category.percentage ?? 0}%` }}
                  >
                    {category.percentage !== null && category.percentage >= 25 && (
                      <span className="font-mono text-xs font-bold leading-[14px] text-primary-content">
                        {earnedPoints(category) ?? 0}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
};

/** The category legend under the bar: the name and the earned points of each category. */
const Legend = ({ groups }: { readonly groups: ReadonlyArray<CompositionGroup> }): ReactElement => {
  const categories = groups
    .flatMap((group) => group.categories)
    .filter((category) => (category.share ?? 0) > 0);
  return (
    <div className="flex gap-3" data-composition-legend="">
      {categories.map((category) => (
        <div
          key={category.id}
          className="flex min-w-0 flex-col gap-1"
          style={{ flexGrow: category.share ?? 0, flexBasis: "0%" }}
        >
          <span className="text-[13px] font-semibold leading-[18px] text-base-content">
            {category.label}
          </span>
          <span className="font-mono text-xs leading-4 text-muted">
            {`${earnedPoints(category) ?? 0} / ${Math.round(category.share ?? 0)} PTS`}
          </span>
        </div>
      ))}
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
            "text-score shrink-0 whitespace-nowrap text-right tabular-nums",
            category.band !== null && bandColor(category.band),
          )}
        >
          {category.percentage}
          <span className="text-xs font-bold text-base-content/65">/100</span>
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
  onFollow,
}: {
  readonly category: CompositionCategory;
  readonly headers: ScoreCompositionProps["headers"];
  readonly notScored: string;
  readonly onFollow: ScoreCompositionProps["onFollow"];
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
              onClick={followHandler(category.href, onFollow)}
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
  onFollow,
  className,
  ...rest
}: ScoreCompositionProps): ReactElement => (
  <div data-score-composition="" className={cx("space-y-4", className)} {...rest}>
    <div className="space-y-3">
      <Bar groups={groups} />
      <Legend groups={groups} />
    </div>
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
              <span className="flex items-center gap-1">
                <span className={cx(group.icon, stepIcon)} aria-hidden="true" />
                {group.label}
              </span>
            </th>
          </tr>
          {group.categories.map((category) => (
            <Row
              key={category.id}
              category={category}
              headers={headers}
              notScored={notScored}
              onFollow={onFollow}
            />
          ))}
        </tbody>
      ))}
    </table>
  </div>
);

/** The points of one category in the headline score, for the bar of the report. */
export type EarnedCategory = {
  readonly id: string;
  readonly label: string;
  readonly tone: CategoryTone;
  readonly earned: number;
  readonly max: number;
  /** The points as text, for example "24 / 35 pts". */
  readonly points: string;
  /** The anchor of the category section. */
  readonly href: string;
};

/** The headline score as one bar: a part per category, each with the points that it earned. */
export const EarnedBar = ({
  categories,
  onFollow,
  className,
  ...rest
}: Omit<HTMLAttributes<HTMLDivElement>, "className" | "children"> & {
  readonly categories: ReadonlyArray<EarnedCategory>;
  readonly onFollow?: ((href: string) => boolean) | undefined;
  readonly className?: string | undefined;
}): ReactElement => (
  <div data-earned-bar="" className={cx("flex w-full flex-col gap-3.5", className)} {...rest}>
    <div className="flex w-full gap-1" aria-hidden="true">
      {categories.map((category) => (
        <div
          key={category.id}
          className="flex h-9 min-w-0 basis-0 overflow-hidden rounded-[8px] bg-base-300"
          style={{ flexGrow: category.max }}
        >
          <div
            className={cx("flex h-full items-center pl-2.5", categoryBarBg(category.tone))}
            style={{ width: `${category.max === 0 ? 0 : (category.earned / category.max) * 100}%` }}
          >
            <span className="font-mono text-xs font-bold leading-[14px] text-primary-content">
              {category.earned}
            </span>
          </div>
        </div>
      ))}
    </div>
    <ul className="flex w-full flex-col gap-2 sm:flex-row sm:items-start sm:gap-1">
      {categories.map((category) => (
        <li
          key={category.id}
          data-composition-category={category.id}
          className="flex min-w-0 items-baseline justify-between gap-1 sm:basis-0 sm:flex-col sm:items-start"
          style={{ flexGrow: category.max }}
        >
          <a
            href={category.href}
            onClick={followHandler(category.href, onFollow)}
            className="text-[13px] font-semibold leading-4 text-base-content hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {category.label}
          </a>
          <span className="shrink-0 font-mono text-[11px] uppercase leading-[14px] tracking-[0.02em] text-muted">
            {category.points}
          </span>
        </li>
      ))}
    </ul>
  </div>
);

export type CategoryTile = {
  readonly id: string;
  readonly label: string;
  readonly tone: CategoryTone;
  /** The points that the category earned and its maximum, or `null` without a score. */
  readonly points: { readonly earned: number; readonly max: number } | null;
  /** The text in place of missing points, for example "n/a" or "Unavailable". */
  readonly stateText: string;
  /** The anchor of the category section. */
  readonly href: string;
  /** The accessible name of the link, for example "Readable content: 19 of 100". */
  readonly accessibleLabel: string;
  /** The step of the agent, for example "Find". */
  readonly step: string;
  /** A concise summary of the checkpoints, for example "3 fail, 2 partial". */
  readonly summary: string;
};

export type CategoryTilesProps = Omit<HTMLAttributes<HTMLElement>, "className" | "children"> & {
  readonly tiles: ReadonlyArray<CategoryTile>;
  /** The accessible name of the list, for example "Category scores". */
  readonly label: string;
  /**
   * Called with the `href` of a tile before the browser follows it. Return
   * `true` to stop the browser: the caller then moves to the target itself.
   */
  readonly onFollow?: ((href: string) => boolean) | undefined;
  readonly className?: string | undefined;
};

const TilePoints = ({ tile }: { readonly tile: CategoryTile }): ReactElement => (
  <span className="flex items-baseline gap-1">
    {tile.points === null ? (
      <span className="font-display text-2xl font-extrabold leading-9 text-muted">
        {tile.stateText}
      </span>
    ) : (
      <>
        <span className="font-display text-[36px] font-extrabold leading-none tracking-[-0.03em] text-base-content">
          {tile.points.earned}
        </span>
        <span className="font-mono text-[13px] font-medium leading-4 text-muted">
          {`/ ${tile.points.max}`}
        </span>
      </>
    )}
  </span>
);

/** One row with a card for each category of the score, each a link to its section. */
export const CategoryTiles = ({
  tiles,
  label,
  onFollow,
  className,
  ...rest
}: CategoryTilesProps): ReactElement => (
  <ul
    aria-label={label}
    data-category-tiles=""
    className={cx("grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4", className)}
    {...rest}
  >
    {tiles.map((tile, index) => (
      <li key={tile.id} className="min-w-0">
        <a
          href={tile.href}
          aria-label={tile.accessibleLabel}
          data-category-tile={tile.id}
          onClick={followHandler(tile.href, onFollow)}
          className="flex h-full flex-col gap-3.5 rounded-[16px] border border-border bg-base-200 p-4 sm:p-[22px] hover:bg-base-300/50 focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <span className="flex items-center justify-between gap-3">
            <span
              className={cx(
                "flex size-[38px] shrink-0 items-center justify-center rounded-[11px] font-display text-base font-extrabold leading-5 tracking-[-0.01em] text-primary-content",
                categoryBarBg(tile.tone),
              )}
              aria-hidden="true"
            >
              {String(index + 1).padStart(2, "0")}
            </span>
            <span className="shrink-0 rounded-full bg-base-300 px-2.5 py-1 font-mono text-[11px] font-medium uppercase leading-[14px] tracking-[0.08em] text-base-content">
              {tile.step}
            </span>
          </span>
          <span className="text-base font-bold leading-[125%] break-words text-base-content sm:text-lg">
            {tile.label}
          </span>
          <TilePoints tile={tile} />
          <span
            className="flex h-1.5 w-full shrink-0 overflow-hidden rounded-full bg-base-300"
            aria-hidden="true"
          >
            {tile.points !== null && tile.points.max > 0 && (
              <span
                className={cx("h-full rounded-full", categoryBarBg(tile.tone))}
                style={{ width: `${(tile.points.earned / tile.points.max) * 100}%` }}
              />
            )}
          </span>
          <span className="text-[13px] leading-[18px] text-muted">{tile.summary}</span>
        </a>
      </li>
    ))}
  </ul>
);
