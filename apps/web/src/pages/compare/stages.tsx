import { FaviconTile } from "@isagentready/ui/atoms/favicon-tile";
import { m } from "@isagentready/i18n";
import type { CompareResult, SideResult } from "@isagentready/rankings-page/compare-model";
import { stageCounts } from "@isagentready/ui/features/stage-strip";
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";
import { cx } from "../scan/cx.ts";
import { stepDesign } from "../scan/report-copy.ts";
import { reportPath } from "./outcome.ts";
import { FOCUS } from "./parts.tsx";
import { dayOf } from "./scan-days.ts";

const stageTones = {
  success: "text-score-high-text",
  warning: "text-score-mid-text",
  error: "text-score-low-text",
  neutral: "text-muted",
} as const;

const stageLabels: Readonly<Record<string, () => string>> = {
  find: stepDesign.find.label,
  read: stepDesign.read.label,
  act: stepDesign.act.label,
};

const StageCard = ({
  locale,
  side,
}: {
  readonly locale: string;
  readonly side: SideResult;
}): ReactElement => {
  const scanDay = dayOf(side, locale);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-[14px] rounded-[20px] border border-border bg-base-200 px-6 py-5">
      <div className="flex min-w-0 items-center gap-2 max-lg:flex-wrap">
        <FaviconTile domain={side.domain} size="xs" />
        <div className="flex min-w-0 flex-1">
          <Link
            href={reportPath(locale, side)}
            title={side.domain}
            className={cx(
              "min-w-0 truncate rounded text-sm font-semibold leading-[18px] text-base-content underline-offset-[3px] hover:underline",
              FOCUS,
            )}
          >
            {side.domain}
          </Link>
        </div>
        <p className="shrink-0 text-xs leading-4 text-muted max-lg:basis-full">
          {scanDay === null
            ? m.default_results_per_stage_3267fa2e()
            : m.web_results_per_stage_date_e7c47b69({ date: scanDay })}
        </p>
      </div>
      <dl
        className="flex gap-2"
        aria-label={m.default_results_per_stage_for_domain_f0a6afae({ domain: side.domain })}
      >
        {stageCounts(side.stages).map((count) => (
          <div
            key={count.stage}
            data-stage={count.stage}
            className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg bg-base-content/[0.03] px-3 py-2 max-sm:px-2"
          >
            <dt className="truncate text-xs leading-4 text-muted">
              {stageLabels[count.stage]?.()}
            </dt>
            <dd
              className={cx(
                "font-display text-[20px] font-extrabold leading-[26px]",
                stageTones[count.tone],
              )}
            >
              {`${count.passed}/${count.total}`}
              <span className="sr-only"> {m.default_passed_f45a6f77()}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
};

/** The passed checkpoints of each site in each step of an agent. */
export const Stages = ({
  locale,
  view,
}: {
  readonly locale: string;
  readonly view: CompareResult;
}): ReactElement => (
  <div id="compare-stages-result" className="flex flex-col gap-4 md:flex-row">
    <StageCard locale={locale} side={view.a} />
    <StageCard locale={locale} side={view.b} />
  </div>
);
