import { m } from "@isagentready/i18n";
import type { HTMLAttributes, ReactElement, ReactNode } from "react";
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

type StatusStyle = {
  readonly icon: string;
  readonly circle: string;
  readonly iconColor: string;
  readonly pill: string;
  readonly pillText: string;
  readonly label: () => string;
};

const statusStyles: Readonly<Record<CheckpointStatus, StatusStyle>> = {
  pass: {
    icon: "ph-check-bold",
    circle: "bg-score-high-tint border-score-high/65",
    iconColor: "text-score-high-text",
    pill: "bg-score-high-tint border-score-high/65",
    pillText: "text-score-high-text",
    label: m.default_passed_6928f697,
  },
  fail: {
    icon: "ph-x-bold",
    circle: "bg-score-low-tint border-score-low/55",
    iconColor: "text-score-low-text",
    pill: "bg-score-low-tint border-score-low/55",
    pillText: "text-score-low-text",
    label: m.default_failed_312c054e,
  },
  partial: {
    icon: "ph-minus-bold",
    circle: "bg-score-mid-tint border-score-mid/65",
    iconColor: "text-score-mid-text",
    pill: "bg-score-mid-tint border-score-mid/65",
    pillText: "text-score-mid-text",
    label: m.default_partial_6fc229a0,
  },
  skip: {
    icon: "ph-minus",
    circle: "bg-base-300 border-border",
    iconColor: "text-muted",
    pill: "bg-base-300 border-border",
    pillText: "text-muted",
    label: m.default_skipped_39ee0b09,
  },
};

const statusPills: Readonly<Record<CheckpointStatus, string>> = {
  pass: "PASS",
  fail: "FAIL",
  partial: "PARTIAL",
  skip: "SKIP",
};

/** The accessible label of the points, for example "3 out of 3 points". */
const pointsLabel = (points: string): string => {
  const [earned, possible] = points.split("/", 2);
  return earned !== undefined && possible !== undefined
    ? m.default_earned_out_of_possible_points_1cf24ccd({ earned, possible })
    : points;
};

/** Formats plain points as `20 / 20 pts`. Gains such as `+11 pts` keep their text. */
const displayPoints = (points: string): string => {
  const parts = points.split("/");
  const [earned, possible] = parts;
  return parts.length === 2 &&
    earned !== undefined &&
    possible !== undefined &&
    earned.trim() !== "" &&
    possible.trim() !== ""
    ? `${earned.trim()} / ${possible.trim()} pts`
    : points;
};

const isPresent = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined && value !== "";

/** True when the evidence reads like a JSON or terminal snippet instead of prose. */
const isCodeEvidence = (text: string): boolean => {
  const trimmed = text.trim();
  return (
    text.includes("\n") ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("[") ||
    trimmed.startsWith("curl ") ||
    trimmed.startsWith("$ ")
  );
};

/** The checkpoint id shown under the title. The report rows set `data-checkpoint`. */
const checkpointIdOf = (id: string | undefined, rest: object): string | undefined => {
  const explicit = Reflect.get(rest, "data-checkpoint");
  if (typeof explicit === "string" && explicit !== "") {
    return explicit;
  }
  if (id === undefined) {
    return undefined;
  }
  const raw = id.replace(/^(?:cp|qw)-/, "");
  return raw.includes(".") ? raw : undefined;
};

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
        "flex size-10 shrink-0 items-center justify-center rounded-full border",
        statusStyles[status].circle,
      )}
    >
      <span
        className={cx("size-4", icon ?? statusStyles[status].icon, statusStyles[status].iconColor)}
        aria-hidden="true"
      />
    </div>
    <span data-checkpoint-status="" className="sr-only">
      {statusStyles[status].label()}
    </span>
  </>
);

const StatusPill = ({ status }: { readonly status: CheckpointStatus }): ReactElement => (
  <span
    aria-hidden="true"
    className={cx(
      "inline-flex h-[26px] w-[84px] shrink-0 items-center justify-center rounded-full border",
      "font-mono text-[11px] font-semibold uppercase leading-[14px] tracking-[0.06em] sm:w-[92px]",
      statusStyles[status].pill,
      statusStyles[status].pillText,
    )}
  >
    {statusPills[status]}
  </span>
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
      className={cx(
        "shrink-0 whitespace-nowrap text-right font-mono text-xs font-medium tabular-nums",
        tone === "gain"
          ? "font-bold text-success"
          : status === "skip"
            ? "text-muted"
            : "text-base-content",
      )}
    >
      {displayPoints(points)}
    </span>
  ) : null;

const MetaColumn = ({ meta }: { readonly meta: string | null | undefined }): ReactElement | null =>
  isPresent(meta) ? (
    <span className="hidden w-[184px] shrink-0 truncate text-[13px] font-medium leading-[18px] text-base-content sm:block">
      {meta}
    </span>
  ) : null;

const RowContent = ({
  label,
  status,
  points,
  pointsTone,
  meta,
  detail,
  icon,
  checkpointId,
  hasDisclosure,
}: {
  readonly label: string;
  readonly status: CheckpointStatus;
  readonly points: string | null | undefined;
  readonly pointsTone: "status" | "gain";
  readonly meta: string | null | undefined;
  readonly detail: string | null | undefined;
  readonly icon: string | undefined;
  readonly checkpointId: string | undefined;
  readonly hasDisclosure: boolean;
}): ReactElement => (
  <>
    <StatusIcon status={status} icon={icon} />
    <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
      <span
        className={cx(
          "break-words text-[15px] font-semibold leading-[130%] text-base-content",
          status === "skip" && "font-medium text-muted",
        )}
      >
        {label}
      </span>
      {checkpointId !== undefined && (
        <span className="break-all font-mono text-[11px] leading-[140%] text-muted">
          {checkpointId}
        </span>
      )}
      {isPresent(meta) && (
        <span className="text-[13px] font-medium leading-[18px] text-base-content/80 sm:hidden">
          {meta}
        </span>
      )}
    </span>
    <MetaColumn meta={meta} />
    <Points status={status} points={points} tone={pointsTone} />
    <StatusPill status={status} />
    {hasDisclosure && (
      <span
        className="result-disclosure-caret ph-caret-down size-4 shrink-0 text-base-content/50 transition-transform duration-200"
        aria-hidden="true"
      />
    )}
    {!hasDisclosure && isPresent(detail) && (
      <span className="mt-0.5 block w-full text-sm text-base-content/80">{linkify(detail)}</span>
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
  open,
  className,
  children,
  ...rest
}: CheckpointRowProps): ReactElement => {
  const checkpointId = checkpointIdOf(id, rest);
  if (id === undefined) {
    return (
      <div className={cx("border-b border-border last:border-b-0", className)} {...rest}>
        <div
          className={cx(
            "flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-[14px] transition-colors duration-150",
            status === "skip" && "text-muted",
          )}
        >
          <RowContent
            label={label}
            status={status}
            points={points}
            pointsTone={pointsTone}
            meta={meta}
            detail={detail}
            icon={icon}
            checkpointId={checkpointId}
            hasDisclosure={false}
          />
        </div>
      </div>
    );
  }
  return (
    <details
      id={id}
      open={open}
      className={cx("result-disclosure border-b border-border last:border-b-0", className)}
      {...rest}
    >
      <summary
        id={`${id}-trigger`}
        className={cx(
          "flex min-h-11 w-full cursor-pointer flex-wrap items-center gap-x-4 gap-y-2 px-4 py-[14px] text-left",
          "transition-colors duration-150 hover:bg-base-content/[0.03]",
          status === "skip" && "text-muted",
        )}
        aria-controls={`${id}-detail`}
      >
        <RowContent
          label={label}
          status={status}
          points={points}
          pointsTone={pointsTone}
          meta={meta}
          detail={detail}
          icon={icon}
          checkpointId={checkpointId}
          hasDisclosure
        />
      </summary>
      <div
        id={`${id}-detail`}
        data-checkpoint-details=""
        className="px-4 pb-4 pt-1 sm:pl-[68px] sm:pr-4"
      >
        <div className="rounded-[14px] border border-border bg-base-100 p-4">
          <div className="space-y-3">
            {isPresent(detail) &&
              (isCodeEvidence(detail) ? (
                <pre
                  tabIndex={0}
                  className="w-full overflow-x-auto rounded-[12px] bg-[#14171E] p-3.5 font-mono text-xs leading-[1.7] text-[#E8E9EC]"
                >
                  <code>{detail}</code>
                </pre>
              ) : (
                <p className="text-sm leading-relaxed text-base-content/80">{linkify(detail)}</p>
              ))}
            {children}
          </div>
        </div>
      </div>
    </details>
  );
};
