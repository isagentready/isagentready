/** The parts that the ranked list and the lists without a rank share: the tabs and the notice. */
import { m } from "@isagentready/i18n";
import type { UnrankedGroup, UnrankedSizes } from "@isagentready/rankings-page/model";
import { formatInteger } from "@isagentready/ui/helpers";
import { Link } from "@isagentready/ui/link";
import { useEffect, type ReactElement } from "react";
import type { PageContext } from "../../shell/context.ts";
import { groupTitles } from "../ranking-outcomes.ts";
import { StateCard } from "../state-card.tsx";

type ResultSet = UnrankedGroup | "ranked";

const RESULT_SETS_ID = "ranking-lists";

const resultSets: ReadonlyArray<{ readonly id: ResultSet; readonly label: () => string }> = [
  { id: "ranked", label: m.web_ranked_websites_446217d2 },
  { id: "not-measurable", label: groupTitles["not-measurable"] },
  { id: "incomplete", label: groupTitles.incomplete },
  { id: "historical", label: groupTitles.historical },
];

const resultSetPath = (locale: string, id: ResultSet): string =>
  id === "ranked" ? `/${locale}/rankings` : `/${locale}/rankings/${id}`;

const tabTones = {
  active: "bg-ink text-ink-content dark:bg-base-content dark:text-base-100",
  rest: "text-base-content max-lg:border max-lg:border-border max-lg:bg-base-200 lg:hover:bg-base-content/[0.04]",
} as const;

const SetSize = ({
  size,
  active,
}: {
  readonly size: number | undefined;
  readonly active: boolean;
}): ReactElement | null =>
  size === undefined ? null : (
    <span
      className={`font-mono text-[11px] leading-[14px] tabular-nums max-lg:font-normal lg:font-semibold ${active ? "text-[#2dd4a8] dark:text-[#08695b]" : "text-muted"}`}
    >
      {formatInteger(size)}
    </span>
  );

/**
 * The switch between the result sets: the ranked websites and the three lists of sites without a
 * current rank. The active set has the active pill and `aria-current`. An industry page shows a
 * part of the ranked websites, so "Ranked websites" is the current set there, but its link leads
 * to the list of all industries (`aria-current="true"`).
 *
 * A phone shows the switch as one row that scrolls. The row scrolls the active set into view.
 */
export const RankingLists = ({
  locale,
  current,
  sizes = {},
}: {
  readonly locale: string;
  readonly current: ResultSet | "industry";
  /** The number of websites in each set that the page knows. */
  readonly sizes?: Partial<UnrankedSizes & { readonly ranked: number }> | undefined;
}): ReactElement => {
  const active = current === "industry" ? "ranked" : current;
  useEffect(() => {
    const nav = document.getElementById(RESULT_SETS_ID);
    const item = nav?.querySelector("[aria-current]");
    if (nav !== null && item instanceof HTMLElement) {
      nav.scrollLeft = Math.max(0, item.offsetLeft - nav.offsetLeft - 16);
    }
  }, [current]);
  return (
    <nav
      id={RESULT_SETS_ID}
      aria-label={m.web_result_sets_942a3f5f()}
      className="flex gap-1.5 max-lg:-mx-4 max-lg:-mb-2 max-lg:overflow-x-auto max-lg:overscroll-x-contain max-lg:px-4 max-lg:py-0.5 max-lg:[scrollbar-width:none] sm:max-lg:-mx-6 sm:max-lg:px-6 lg:w-fit lg:gap-[2px] lg:rounded-full lg:border lg:border-border lg:bg-base-200 lg:p-[5px]"
    >
      {resultSets.map(({ id, label }) => {
        const isActive = id === active;
        const currentValue = current === "industry" ? "true" : "page";
        return (
          <Link
            key={id}
            href={resultSetPath(locale, id)}
            aria-current={isActive ? currentValue : undefined}
            className={`relative flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-[14px] text-[13px] font-semibold leading-4 transition-colors duration-200 after:absolute after:inset-x-0 after:-inset-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring max-lg:h-10 lg:px-[18px] lg:py-[10px] lg:text-sm lg:leading-[18px] ${tabTones[isActive ? "active" : "rest"]}`}
          >
            {label()}
            <SetSize size={sizes[id]} active={isActive} />
          </Link>
        );
      })}
    </nav>
  );
};

/**
 * The notice of the rankings rebuild after the cutover, above the list. The list stays usable.
 * The stage setting `RANKINGS_REBUILD_NOTICE` turns it on (`shell/rankings-notice-binding.ts`).
 */
export const RebuildNotice = ({
  context,
}: {
  readonly context: PageContext;
}): ReactElement | null =>
  context.shell.rankingsRebuildNotice ? (
    <StateCard
      id="rankings-rebuild-notice"
      tone="high"
      heading="p"
      title={`${m.web_we_are_rebuilding_the_rankings_faa06654()}.`}
      description={m.web_each_new_scan_uses_methodology_version_e61602f9({
        version: context.shell.methodology.version,
      })}
    />
  ) : null;
