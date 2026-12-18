import { m } from "@isagentready/i18n";
import type { CompareResult } from "@isagentready/rankings-page/compare-model";
import { ComparisonRadarChart } from "@isagentready/ui/charts";
import type { ReactElement } from "react";
import { isHeadline } from "./outcome.ts";

/** A radar needs three axes. */
const MIN_AXES = 3;

/**
 * The radar of a stored comparison of an earlier methodology. The four categories of methodology
 * 2027-01 give a radar of a diamond, or of a triangle without Agent interfaces, so a comparison
 * with headline outcomes has none.
 */
export const LegacyRadar = ({ view }: { readonly view: CompareResult }): ReactElement | null => {
  if (isHeadline(view)) return null;
  const others = new Map(view.b.segments.map((segment) => [segment.target, segment]));
  const shared = view.a.segments.flatMap((a) => {
    const b = others.get(a.target);
    return b === undefined ? [] : [{ a: { ...a, axis: a.label }, b: { ...b, axis: a.label } }];
  });
  if (shared.length < MIN_AXES) {
    return (
      <div className="flex flex-col gap-[10px] rounded-[20px] border border-dashed border-[var(--field-border)] bg-base-200 p-6">
        <p className="text-xs font-semibold leading-4 text-muted">
          {m.web_count_shared_axis_8ee09677({ count: shared.length })}
        </p>
        <p className="text-sm leading-[21px] text-base-content">
          {m.web_a_radar_chart_requires_three_categories_1f553b4b()}
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-7 rounded-[20px] border border-border bg-base-200 p-5 lg:flex-row lg:items-center lg:p-6">
      <div className="min-w-0 lg:w-[600px] lg:shrink-0">
        <ComparisonRadarChart
          id="compare-radar"
          data1={shared.map(({ a }) => a)}
          data2={shared.map(({ b }) => b)}
          domain1={view.a.domain}
          domain2={view.b.domain}
          height={380}
          showWeights
        />
      </div>
      <div className="flex min-w-0 flex-col gap-[10px]">
        <h3 className="font-body text-base font-bold leading-[22px] tracking-normal text-base-content">
          {m.default_radar_d28bb7a5()}
        </h3>
        <p className="text-[13px] leading-[19px] text-muted">
          {m.web_count_categories_have_a_score_for_9f134c79({
            count: String(shared.length),
            methodology: view.methodologyVersion ?? "",
          })}
        </p>
      </div>
    </div>
  );
};
