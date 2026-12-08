import { m } from "@isagentready/i18n";
import type { HTMLAttributes, ReactElement, ReactNode } from "react";
import { Badge } from "../atoms/badge.tsx";
import { cx } from "../lib/cx.ts";
import { linkify } from "../lib/helpers.tsx";

export type CheckpointStatus = "pass" | "fail" | "partial" | "skip";

export type CheckpointRowProps = Omit<HTMLAttributes<HTMLElement>, "className" | "children"> & {
  /** With an id, the row is a disclosure with the detail and the children. */
  readonly id?: string | undefined;
  readonly label: string;
  readonly status: CheckpointStatus;
  /** The points, for example `3/3`. */
  readonly points?: string | null | undefined;
  /**
   * The color of the points: `status` follows the status of the row, `gain`
   * shows a possible gain in the success tone. The default is `status`.
   */
  readonly pointsTone?: "status" | "gain" | undefined;
  /** Optional scoring or evidence context. */
  readonly meta?: string | null | undefined;
  readonly detail?: string | null | undefined;
  /** Replaces the status icon. */
  readonly icon?: string | undefined;
  readonly open?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children?: ReactNode;
};

const statusStyles: Readonly<
  Record<
    CheckpointStatus,
    {
      readonly icon: string;
      readonly background: string;
      readonly text: string;
      readonly points: string;
      readonly label: () => string;
    }
  >
> = {
  pass: {
    icon: "ph-check-bold",
    background: "bg-success/15",
    text: "text-success",
    points: "text-base-content/70",
    label: m.default_passed_6928f697,
  },
  fail: {
    icon: "ph-x-bold",
    background: "bg-error/15",
    text: "text-error",
    points: "text-error",
    label: m.default_failed_312c054e,
  },
  partial: {
    icon: "ph-minus-bold",
    background: "bg-warning/15",
    text: "text-warning",
    points: "text-warning",
    label: m.default_partial_6fc229a0,
  },
  skip: {
    icon: "ph-minus",
    background: "bg-base-content/10",
    text: "text-base-content/70",
    points: "text-base-content/70",
    label: m.default_skipped_39ee0b09,
  },
};

/** The accessible label of the points, for example "3 out of 3 points". */
const pointsLabel = (points: string): string => {
  const [earned, possible] = points.split("/", 2);
  return earned !== undefined && possible !== undefined
    ? m.default_earned_out_of_possible_points_1cf24ccd({ earned, possible })
    : points;
};

const isPresent = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined && value !== "";

const StatusIcon = ({
  status,
  icon,
}: {
  readonly status: CheckpointStatus;
  readonly icon: string | undefined;
}): ReactElement => (
  <>
    <div
      className={cx(
        "shrink-0 flex items-center justify-center size-8 rounded-full",
        statusStyles[status].background,
      )}
    >
      <span
        className={cx(icon ?? statusStyles[status].icon, "size-3.5", statusStyles[status].text)}
        aria-hidden="true"
      />
    </div>
    <span data-checkpoint-status="" className="sr-only">
      {statusStyles[status].label()}
    </span>
  </>
);

const Points = ({
  status,
  points,
  tone,
}: {
  readonly status: CheckpointStatus;
  readonly points: string | null | undefined;
  readonly tone: "status" | "gain";
}): ReactElement | null =>
  isPresent(points) ? (
    <span
      data-checkpoint-points=""
      aria-label={pointsLabel(points)}
      className={
        tone === "gain"
          ? "text-sm font-bold whitespace-nowrap tabular-nums shrink-0 text-success"
          : cx("text-sm font-mono font-medium shrink-0", statusStyles[status].points)
      }
    >
      {points}
    </span>
  ) : null;

const Label = ({
  label,
  meta,
}: {
  readonly label: string;
  readonly meta: string | null | undefined;
}): ReactElement => (
  <>
    <span>{label}</span>
    {isPresent(meta) && (
      <Badge variant="subtle" size="sm">
        {meta}
      </Badge>
    )}
  </>
);

/** A checkpoint result row. With an id, it opens to show the detail and the children. */
export const CheckpointRow = ({
  id,
  label,
  status,
  points,
  pointsTone = "status",
  meta,
  detail,
  icon,
  className,
  children,
  ...rest
}: CheckpointRowProps): ReactElement => {
  if (id === undefined) {
    return (
      <div className={cx("border-b border-base-content/5 last:border-b-0", className)} {...rest}>
        <div
          className={cx(
            "flex items-center gap-3 py-3 px-4",
            "transition-colors duration-150",
            status === "skip" && "text-base-content/70",
          )}
        >
          <StatusIcon status={status} icon={icon} />
          <div className="flex-1 min-w-0">
            <span className="flex flex-col items-start gap-1 text-sm font-medium sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
              <Label label={label} meta={meta} />
            </span>
            {isPresent(detail) && (
              <span className="mt-0.5 block text-sm text-base-content/80">{linkify(detail)}</span>
            )}
          </div>
          <Points status={status} points={points} tone={pointsTone} />
        </div>
      </div>
    );
  }
  return (
    <details
      id={id}
      className={cx("result-disclosure border-b border-base-content/5 last:border-b-0", className)}
      {...rest}
    >
      <summary
        id={`${id}-trigger`}
        className={cx(
          "flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left",
          "transition-colors duration-150",
          "cursor-pointer hover:bg-base-content/[0.04]",
          status === "skip" && "text-base-content/70",
        )}
        aria-controls={`${id}-detail`}
      >
        <StatusIcon status={status} icon={icon} />
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1 text-sm font-medium break-words sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
          <Label label={label} meta={meta} />
        </span>
        <Points status={status} points={points} tone={pointsTone} />
        <span
          id={`${id}-chevron`}
          className="result-disclosure-caret ph-caret-down size-3.5 shrink-0 opacity-40 transition-transform duration-200"
          aria-hidden="true"
        />
      </summary>
      <div
        id={`${id}-detail`}
        data-checkpoint-details=""
        className="px-3 pb-4 pt-2 sm:px-4 md:pl-[3.75rem]"
      >
        <div className="space-y-3">
          {isPresent(detail) && (
            <p className="text-sm leading-relaxed text-base-content/80">{linkify(detail)}</p>
          )}
          {children}
        </div>
      </div>
    </details>
  );
};
