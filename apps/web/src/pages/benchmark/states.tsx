import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import type { PageContext } from "../../shell/context.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { PAGE_WASH } from "../page-wash.ts";
import { Title } from "../rankings/frame.tsx";
import { StateAction } from "../state-card.tsx";
import { ReportName } from "./title.tsx";

/** The page before the first report is published. */
export const BenchmarkEmpty = ({ context }: { readonly context: PageContext }): ReactElement => (
  <>
    <div className={PAGE_WASH}>
      <div className="content-product flex flex-col gap-8 px-4 pt-7 sm:px-6 lg:gap-10 lg:pt-[86px]">
        <Title>
          <ReportName />
        </Title>
        <div className="flex flex-col items-center gap-[10px] rounded-[20px] border border-border bg-base-200 px-5 py-12 text-center">
          <span className="ph-chart-line-up size-7 text-primary" aria-hidden="true" />
          <h2 className="font-display text-lg font-extrabold leading-[22px] tracking-normal text-base-content">
            {m.default_research_report_coming_soon_9ba915e2()}
          </h2>
          <p className="text-sm leading-[150%] text-muted">
            {m.default_the_latest_research_report_is_not_cd5f0712()}
          </p>
          <div className="mt-1.5 flex flex-wrap justify-center gap-x-2 gap-y-3">
            <StateAction href={`/${context.locale}/rankings`}>
              {m.default_explore_current_rankings_652a1d6a()}
            </StateAction>
            <StateAction href={`/${context.locale}/methodology`} variant="outline">
              {m.default_read_the_methodology_29720e1f()}
            </StateAction>
          </div>
        </div>
      </div>
    </div>
    <PageFooter context={context} />
  </>
);

export const BenchmarkUnavailable = ({
  context,
}: {
  readonly context: PageContext;
}): ReactElement => (
  <>
    <section className="content-product px-4 py-16 sm:px-6">
      <div className="flex gap-3 rounded-[16px] border border-score-low/40 bg-score-low-tint p-[18px]">
        <span className="ph-warning size-[22px] shrink-0 text-score-low-text" aria-hidden="true" />
        <div className="flex flex-col gap-1.5">
          <h1 className="font-display text-lg font-extrabold leading-[22px] tracking-normal text-base-content">
            {m.web_could_not_load_the_research_report_6e910161()}
          </h1>
          <p className="text-sm leading-[150%] text-base-content">
            {m.default_something_went_wrong_please_try_refreshing_f2830ace()}
          </p>
        </div>
      </div>
    </section>
    <PageFooter context={context} />
  </>
);
