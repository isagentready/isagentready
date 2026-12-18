import { m } from "@isagentready/i18n";
import type {
  CategoryPair,
  CheckpointPair,
  CheckpointSide,
  CompareResult,
} from "@isagentready/rankings-page/compare-model";
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";
import { cx } from "../scan/cx.ts";
import { checkpointEdge, type Outcome } from "./outcome.ts";
import { FOCUS, LABEL } from "./parts.tsx";

const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_140px_140px_90px]";

type StatusDesign = {
  readonly icon: string;
  readonly tone: string;
  readonly label: () => string;
};

const statuses: Readonly<Record<CheckpointSide["status"], StatusDesign>> = {
  pass: {
    icon: "ph-check-bold",
    tone: "border-score-high/65 bg-score-high-tint text-score-high-text",
    label: m.web_pass_cbacfc16,
  },
  partial: {
    icon: "ph-minus-bold",
    tone: "border-score-mid/75 bg-score-mid-tint text-score-mid-text",
    label: m.web_partial_6fc229a0,
  },
  fail: {
    icon: "ph-x-bold",
    tone: "border-score-low/55 bg-score-low-tint text-score-low-text",
    label: m.web_fail_36964a8f,
  },
  skip: {
    icon: "ph-minus-bold",
    tone: "border-border bg-base-300 text-muted",
    label: m.web_skip_fcab8728,
  },
  not_measured: {
    icon: "ph-minus-bold",
    tone: "border-border bg-base-300 text-muted",
    label: m.web_not_measured_0f06cd50,
  },
};

const earnedText = (side: CheckpointSide | null): string =>
  side === null || side.score === null || side.maxScore === null
    ? ""
    : ` ${String(side.score)}/${String(side.maxScore)}`;

const Status = ({
  side,
  domain,
}: {
  readonly side: CheckpointSide | null;
  readonly domain: string;
}): ReactElement => {
  const status = statuses[side?.status ?? "not_measured"];
  return (
    <div className="min-w-0">
      <p className="mb-1 truncate text-xs leading-4 text-muted lg:sr-only">{domain}</p>
      <p className="flex items-center gap-2">
        <span
          className={cx(
            "flex size-6 shrink-0 items-center justify-center rounded-full border",
            status.tone,
          )}
          aria-hidden="true"
        >
          <span className={cx(status.icon, "size-[10px]")} />
        </span>
        <span className="font-mono text-[10px] font-semibold uppercase leading-3 tracking-[0.06em] text-base-content">
          {`${status.label()}${earnedText(side)}`}
        </span>
      </p>
    </div>
  );
};

const edges: Readonly<Record<Outcome, { readonly tone: string; readonly label: () => string }>> = {
  a: { tone: "text-score-high-text", label: () => "A" },
  b: { tone: "text-base-content", label: () => "B" },
  tie: { tone: "text-muted", label: m.web_tie_06679133 },
  none: { tone: "text-muted", label: () => "-" },
};

/** What the scanner found on a side that did not pass, with the bot protection caveat. */
const Findings = ({
  pair,
  view,
}: {
  readonly pair: CheckpointPair;
  readonly view: CompareResult;
}): ReactElement => (
  <>
    {(["a", "b"] as const).flatMap((key) => {
      const side = pair[key];
      const texts =
        side === null || side.status === "pass"
          ? []
          : [side.details, side.caveat].filter((text) => text !== null && text !== "");
      return texts.length === 0
        ? []
        : [
            <p
              key={key}
              className="mt-1 max-w-[560px] text-xs leading-4 text-muted [overflow-wrap:anywhere]"
            >
              {`${view[key].domain}: ${texts.join(" ")}`}
            </p>,
          ];
    })}
  </>
);

const CheckpointName = ({ pair }: { readonly pair: CheckpointPair }): ReactElement => (
  <p className="text-sm font-semibold leading-[18px] text-base-content">
    {pair.chip === null ? (
      pair.name
    ) : (
      <Link
        href={pair.chip.detailPath}
        className={cx("rounded underline-offset-[3px] hover:underline", FOCUS)}
      >
        {pair.name}
      </Link>
    )}
  </p>
);

const CheckpointRow = ({
  pair,
  view,
}: {
  readonly pair: CheckpointPair;
  readonly view: CompareResult;
}): ReactElement => {
  const edge = edges[checkpointEdge(pair)];
  return (
    <li
      className={cx(
        COLUMNS,
        "items-center gap-x-3 gap-y-3 border-b border-border py-3 last:border-b-0 lg:gap-x-0",
      )}
    >
      <div className="min-w-0 max-lg:col-span-3 lg:pr-4">
        <CheckpointName pair={pair} />
        <p className="mt-0.5 font-mono text-[10px] leading-3 text-muted">{pair.id}</p>
        <Findings pair={pair} view={view} />
      </div>
      <Status side={pair.a} domain={view.a.domain} />
      <Status side={pair.b} domain={view.b.domain} />
      <p
        className={cx(
          "text-right font-mono text-[11px] font-bold uppercase leading-[14px] tracking-[0.06em] max-lg:self-end max-lg:pb-[5px]",
          edge.tone,
        )}
      >
        <span className="sr-only">{`${m.web_edge_c2b0629e()}: `}</span>
        {edge.label()}
      </p>
    </li>
  );
};

/** The checkpoints that both scans of a category have, with the side that is ahead. */
export const Checkpoints = ({
  pair,
  view,
}: {
  readonly pair: CategoryPair;
  readonly view: CompareResult;
}): ReactElement =>
  pair.checkpoints.length === 0 ? (
    <p className="text-sm leading-[21px] text-muted">
      {m.web_no_paired_checkpoints_in_this_category_6475d291()}
    </p>
  ) : (
    <div className="rounded-[14px] border border-border bg-base-100 px-[14px] py-1 lg:px-[18px]">
      <div
        className={cx(
          COLUMNS,
          LABEL,
          "border-b border-border py-[10px] font-semibold text-muted max-lg:hidden",
        )}
        aria-hidden="true"
      >
        <span>{m.default_checkpoint_58f0eb01()}</span>
        <span className="truncate pr-3">{view.a.domain}</span>
        <span className="truncate pr-3">{view.b.domain}</span>
        <span className="text-right">{m.web_edge_c2b0629e()}</span>
      </div>
      <ul>
        {pair.checkpoints.map((checkpoint) => (
          <CheckpointRow key={checkpoint.id} pair={checkpoint} view={view} />
        ))}
      </ul>
    </div>
  );
