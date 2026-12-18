import { m } from "@isagentready/i18n";
import type { HTMLAttributes, ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";
import { linkify } from "../lib/helpers.tsx";

export type CheckpointStatus = "pass" | "fail" | "partial" | "skip" | "not_measured";

export type CheckpointRowProps = Omit<HTMLAttributes<HTMLElement>, "className" | "children"> & {
  /** With an id, the row is a disclosure with the detail and the children. */
  readonly id?: string | undefined;
  readonly label: string;
  readonly status: CheckpointStatus;
  /** The id of the checkpoint, below the label. */
  readonly checkpointId?: string | undefined;
  /** The points, for example `3/3`. */
  readonly points?: string | null | undefined;
  /**
   * The color of the points: `status` follows the status of the row, `gain`
   * shows a possible gain in the success tone. The default is `status`.
   */
  readonly pointsTone?: "status" | "gain" | undefined;
  /** Optional scoring or evidence context, for example the category. */
  readonly meta?: string | null | undefined;
  readonly detail?: string | null | undefined;
  readonly open?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children?: ReactNode;
};

type StatusStyle = {
  readonly icon: string;
  /** The border, the background and the text color of the circle and the pill. */
  readonly tone: string;
  readonly label: () => string;
  readonly pill: () => string;
};

const statusStyles: Readonly<Record<CheckpointStatus, StatusStyle>> = {
  pass: {
    icon: "ph-check-bold",
    tone: "border-score-high/65 bg-score-high-tint text-score-high-text",
    label: m.default_passed_6928f697,
    pill: m.web_pass_cbacfc16,
  },
  fail: {
    icon: "ph-x-bold",
    tone: "border-score-low/65 bg-score-low-tint text-score-low-text",
    label: m.default_failed_312c054e,
    pill: m.web_fail_36964a8f,
  },
  partial: {
    icon: "ph-minus-bold",
    tone: "border-score-mid/75 bg-score-mid-tint text-score-mid-text",
    label: m.default_partial_6fc229a0,
    pill: m.web_partial_6fc229a0,
  },
  skip: {
    icon: "ph-minus-bold",
    tone: "border-dashed border-[var(--field-border)] text-muted",
    label: m.default_skipped_39ee0b09,
    pill: m.web_skip_fcab8728,
  },
  not_measured: {
    icon: "ph-question-bold",
    tone: "border-border bg-base-300 text-muted",
    label: m.rendering_not_measured_0f06cd50,
    pill: m.web_not_measured_0f06cd50,
  },
};

const isPresent = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined && value !== "";

type PointsText = { readonly label: string; readonly wide: string; readonly compact: string };

/** Points such as `3/10` as "3 / 10 pts" with a spoken label. A gain such as `+11 pts` stays as it is. */
const pointsText = (points: string): PointsText => {
  const [earned, possible] = points.split("/", 2);
  return earned === undefined || possible === undefined
    ? { label: points, wide: points, compact: points }
    : {
        label: m.default_earned_out_of_possible_points_1cf24ccd({ earned, possible }),
        wide: `${earned} / ${possible} ${m.web_pts_0573fe6c()}`,
        compact: points,
      };
};

const Points = ({
  points,
  tone,
}: {
  readonly points: string;
  readonly tone: "status" | "gain";
}): ReactElement => {
  const text = pointsText(points);
  return (
    <span
      data-checkpoint-points=""
      aria-label={text.label}
      className={cx(
        "shrink-0 text-right font-mono text-[11px] leading-4 whitespace-nowrap tabular-nums sm:w-[92px] sm:text-xs",
        tone === "gain" ? "font-bold text-score-high-text" : "font-medium text-base-content",
      )}
    >
      {text.wide === text.compact ? (
        text.wide
      ) : (
        <>
          <span className="max-sm:hidden">{text.wide}</span>
          <span className="font-semibold sm:hidden">{text.compact}</span>
        </>
      )}
    </span>
  );
};

type RowContentProps = Pick<
  CheckpointRowProps,
  "label" | "status" | "checkpointId" | "points" | "pointsTone" | "meta"
>;

const RowContent = ({
  label,
  status,
  checkpointId,
  points,
  pointsTone = "status",
  meta,
}: RowContentProps): ReactElement => {
  const style = statusStyles[status];
  return (
    <>
      <span
        className={cx(
          "flex size-[22px] shrink-0 items-center justify-center rounded-full border sm:size-8",
          style.tone,
        )}
        aria-hidden="true"
      >
        <span className={cx("size-3 sm:size-[15px]", style.icon)} />
      </span>
      <span data-checkpoint-status="" className="sr-only">
        {style.label()}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:gap-[3px]">
        <span className="text-sm font-semibold leading-[19px] break-words text-base-content sm:text-[15px] sm:leading-[130%]">
          {label}
        </span>
        {checkpointId !== undefined && (
          <span className="font-mono text-[10px] leading-3 break-all text-muted sm:text-[11px] sm:leading-[140%]">
            {checkpointId}
          </span>
        )}
      </span>
      {isPresent(meta) && (
        <span className="hidden w-[184px] shrink-0 text-[13px] font-medium leading-4 text-base-content lg:block">
          {meta}
        </span>
      )}
      {isPresent(points) ? (
        <Points points={points} tone={pointsTone} />
      ) : (
        <span className="hidden w-[92px] shrink-0 lg:block" />
      )}
      <span
        aria-hidden="true"
        className={cx(
          "hidden h-[26px] min-w-[92px] shrink-0 items-center justify-center rounded-full border px-2.5 font-mono text-[11px] font-semibold uppercase leading-[14px] tracking-[0.06em] whitespace-nowrap sm:inline-flex",
          style.tone,
        )}
      >
        {style.pill()}
      </span>
    </>
  );
};

const rowLayout = "flex min-h-11 w-full items-center gap-3 py-3 sm:gap-4 sm:py-3.5";

/** A checkpoint result row. With an id, it opens to show the detail and the children. */
export const CheckpointRow = ({
  id,
  label,
  status,
  checkpointId,
  points,
  pointsTone,
  meta,
  detail,
  open,
  className,
  children,
  ...rest
}: CheckpointRowProps): ReactElement => {
  const content = (
    <RowContent
      label={label}
      status={status}
      checkpointId={checkpointId}
      points={points}
      pointsTone={pointsTone}
      meta={meta}
    />
  );
  const text = isPresent(detail) ? (
    <p className="text-sm leading-[150%] break-words text-base-content">{linkify(detail)}</p>
  ) : null;
  if (id === undefined) {
    return (
      <div className={cx("border-b border-border last:border-b-0", className)} {...rest}>
        <div className={rowLayout}>{content}</div>
        {text !== null && <div className="pb-3.5 sm:pl-12">{text}</div>}
      </div>
    );
  }
  return (
    <details
      id={id}
      open={open}
      className={cx("checkpoint-row border-b border-border last:border-b-0", className)}
      {...rest}
    >
      <summary
        id={`${id}-trigger`}
        className={cx(
          rowLayout,
          "cursor-pointer list-none rounded-lg text-left hover:bg-base-content/[0.02] focus-visible:outline-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden",
        )}
        aria-controls={`${id}-detail`}
      >
        {content}
        <span
          className="ph-caret-right-bold size-4 shrink-0 text-[var(--field-border)] transition-transform duration-200 max-sm:hidden [[open]>summary>&]:rotate-90"
          aria-hidden="true"
        />
      </summary>
      <div
        id={`${id}-detail`}
        data-checkpoint-details=""
        className="mb-[18px] flex min-w-0 flex-col gap-3 rounded-[14px] border border-border bg-base-100 px-4 py-4 sm:ml-12 sm:px-[18px]"
      >
        {text}
        {children}
      </div>
    </details>
  );
};
