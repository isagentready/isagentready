import { m } from "@isagentready/i18n";
import type {
  BenchmarkCheckpointGroup,
  BenchmarkCheckpointRow,
  BenchmarkStageId,
} from "@isagentready/rankings-page/benchmark-model";
import { TabPanel, Tabs } from "@isagentready/ui/atoms/tabs";
import { Link } from "@isagentready/ui/link";
import { useState, type ReactElement } from "react";
import { FOCUS, LABEL, Swatch } from "../compare/parts.tsx";
import { cx } from "../scan/cx.ts";
import { stableIdOf } from "./checkpoint-id.ts";
import { storedCount, storedText } from "./numbers.ts";

type Outcome = keyof BenchmarkCheckpointRow["rates"];

const stageNames: Readonly<Record<BenchmarkStageId, () => string>> = {
  find: m.default_find_c62a34f0,
  read: m.default_read_66329e47,
  act: m.default_act_d7ff2701,
  other: m.default_other_6d1bbdaf,
};

const outcomes: ReadonlyArray<{
  readonly id: Outcome;
  readonly tone: string;
  readonly label: () => string;
  /** The head of the narrow column. */
  readonly short: () => string;
}> = [
  {
    id: "pass",
    tone: "bg-score-high",
    label: m.web_pass_cbacfc16,
    short: m.web_pass_f78fdfda,
  },
  {
    id: "partial",
    tone: "bg-score-mid",
    label: m.web_partial_6fc229a0,
    short: m.web_part_4cfc75e0,
  },
  { id: "fail", tone: "bg-score-low", label: m.web_fail_36964a8f, short: m.web_fail_b2eb3dc3 },
  {
    id: "skip",
    tone: "bg-base-content/20",
    label: m.web_skip_fcab8728,
    short: m.web_skip_75abd7bc,
  },
];

/**
 * The grid of the head and of each row. On a phone the name and the bar each have a full line above
 * the four rates. The roles in the markup keep the table semantics of the grid.
 */
const ROW =
  "grid grid-cols-4 items-center gap-x-[18px] gap-y-2 border-b border-border md:grid-cols-[minmax(0,1fr)_minmax(120px,200px)_repeat(4,44px)]";
const WIDE = "col-span-4 md:col-span-1";

const Mix = ({ row }: { readonly row: BenchmarkCheckpointRow }): ReactElement => (
  <span className="flex h-3 w-full gap-[2px]" aria-hidden="true">
    {outcomes.map(({ id, tone }) => {
      const count = storedCount(row.rates[id].count);
      return count === 0 ? null : (
        <span
          key={id}
          className={cx("h-3 basis-0 rounded-[2px]", tone)}
          style={{ flexGrow: count }}
        />
      );
    })}
  </span>
);

const Name = ({ row }: { readonly row: BenchmarkCheckpointRow }): ReactElement => (
  <span className="flex min-w-0 flex-col items-start gap-[2px]">
    {row.path === null ? (
      <span className="text-sm font-semibold leading-[18px] text-base-content">{row.name}</span>
    ) : (
      <Link
        href={row.path}
        className={cx(
          "text-sm font-semibold leading-[18px] text-base-content underline-offset-[3px] hover:underline",
          FOCUS,
        )}
      >
        {row.name}
      </Link>
    )}
    <span className="flex max-w-full flex-wrap gap-x-2 font-mono text-[10px] leading-3 text-muted">
      {[stableIdOf(row), ...row.arIds].map((id) => (
        <span key={id} className="min-w-0 break-words">
          {id}
        </span>
      ))}
    </span>
  </span>
);

const byPassCount = (
  rows: ReadonlyArray<BenchmarkCheckpointRow>,
): ReadonlyArray<BenchmarkCheckpointRow> =>
  [...rows].sort(
    (left, right) => storedCount(right.rates.pass.count) - storedCount(left.rates.pass.count),
  );

const StageTable = ({
  group,
  locale,
}: {
  readonly group: BenchmarkCheckpointGroup;
  readonly locale: string;
}): ReactElement => (
  <div
    role="table"
    data-stage={group.id}
    aria-label={m.default_stable_checkpoint_outcome_rates_table_d0cdfcb9()}
  >
    <div role="row" className={cx(ROW, "py-[10px]")}>
      <span role="columnheader" className={cx(LABEL, WIDE, "font-semibold text-muted")}>
        {m.default_checkpoint_58f0eb01()}
      </span>
      <span role="columnheader" className={cx(LABEL, "font-semibold text-muted max-md:sr-only")}>
        {m.web_outcome_mix_0187a363()}
      </span>
      {outcomes.map(({ id, label, short }) => (
        <span
          key={id}
          role="columnheader"
          aria-label={label()}
          className={cx(LABEL, "font-semibold text-muted md:text-right")}
        >
          {short()}
        </span>
      ))}
    </div>
    {byPassCount(group.rows).map((row) => (
      <div
        key={row.id}
        role="row"
        data-checkpoint-row={row.id}
        className={cx(ROW, "py-[13px] last:border-b-0")}
      >
        <span role="cell" className={cx(WIDE, "min-w-0")}>
          <Name row={row} />
        </span>
        <span role="cell" className={WIDE}>
          <Mix row={row} />
        </span>
        {outcomes.map(({ id }) => (
          <span
            key={id}
            role="cell"
            data-status={id}
            className={cx(
              "flex flex-col font-mono text-xs leading-[14px] tabular-nums md:text-right",
              id === "pass" ? "font-semibold text-base-content" : "font-medium text-muted",
            )}
          >
            <span>{row.rates[id].rate}</span>
            <span className="text-[10px] font-normal leading-3 text-muted">
              {storedText(row.rates[id].count, locale)}
            </span>
          </span>
        ))}
      </div>
    ))}
  </div>
);

const StageFooter = ({ group }: { readonly group: BenchmarkCheckpointGroup }): ReactElement => (
  <div className="mt-[14px] flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
    <ul className="flex flex-wrap items-center gap-x-[14px] gap-y-2">
      {outcomes.map(({ id, tone, label }) => (
        <li key={id} className="flex items-center gap-1.5">
          <Swatch tones={[tone]} />
          <span className="font-mono text-[10px] font-medium uppercase leading-3 tracking-[0.06em] text-muted">
            {label()}
          </span>
        </li>
      ))}
    </ul>
    <p className="text-xs leading-4 text-muted">
      {m.web_stage_count_stable_checkpoint_0b77f9f5({
        stage: stageNames[group.id](),
        count: group.rows.length,
      })}
    </p>
  </div>
);

const tabsClass = cx(
  "max-w-full shrink-0 gap-[2px]! bg-base-300!",
  "[&>button]:px-4! [&>button]:py-[7px]! [&>button]:text-[13px]! [&>button]:font-medium! [&>button]:leading-4! [&>button]:text-base-content!",
  "[&>button[aria-selected=true]]:font-bold! [&>button]:pointer-coarse:min-h-11",
);

export const Checkpoints = ({
  groups,
  locale,
}: {
  readonly groups: ReadonlyArray<BenchmarkCheckpointGroup>;
  readonly locale: string;
}): ReactElement | null => {
  const first = groups.find((group) => group.rows.length > 0)?.id;
  const [active, setActive] = useState(first);
  if (first === undefined) {
    return null;
  }
  return (
    <section
      aria-labelledby="checkpoints-title"
      className="min-w-0 grow basis-0 rounded-[20px] border border-border bg-base-200 px-5 py-6 sm:px-[26px]"
    >
      <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
        <h2
          id="checkpoints-title"
          className="mt-2 min-w-0 font-display text-[20px] font-extrabold leading-[110%] tracking-[-0.015em] text-base-content"
        >
          {m.web_table_number_title_efe82fba({
            number: "2",
            title: m.web_checkpoint_outcomes_in_this_edition_only_5287254d(),
          })}
        </h2>
        <Tabs
          id="research-stage-tabs"
          mode="tabs"
          ariaLabel={m.default_stages_be7ee844()}
          active={active ?? first}
          tabs={groups.map((group) => ({ id: group.id, label: stageNames[group.id]() }))}
          onChange={(tab) => setActive(groups.find((group) => group.id === tab)?.id)}
          className={tabsClass}
        />
      </div>
      {groups.map((group) => (
        <TabPanel
          key={group.id}
          tabsId="research-stage-tabs"
          tab={group.id}
          active={group.id === (active ?? first)}
          className="mt-4"
        >
          <StageTable group={group} locale={locale} />
          <StageFooter group={group} />
        </TabPanel>
      ))}
    </section>
  );
};
