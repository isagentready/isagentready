/** The notice of an action on the monitoring pages. */
import type { Notice } from "@isagentready/monitoring-page/model";
import { type ReactElement, type ReactNode, useEffect, useRef } from "react";
import { noticeText } from "./copy.ts";
import type { Locale } from "./paths.ts";

const noticeTones = {
  status: { box: "border-border bg-base-200 text-base-content", icon: "ph-info-bold" },
  limit: {
    box: "border-score-mid/60 bg-score-mid-tint text-base-content",
    icon: "ph-warning-bold text-score-mid-text",
  },
  alert: {
    box: "border-score-low/40 bg-score-low-tint text-score-low-text",
    icon: "ph-warning-circle-bold",
  },
} as const;

/** A limit is not a fault of the visitor, so it gets the tone of a warning. */
const toneOf = (notice: Notice): keyof typeof noticeTones =>
  notice.key === "rate_limited_request" ? "limit" : notice.kind;

/** A notice with its icon. `alert` interrupts a screen reader, `status` waits. */
export const NoticeCard = ({
  id,
  notice,
  className = "",
  children,
}: {
  readonly id: string;
  readonly notice: Notice;
  readonly className?: string;
  readonly children: ReactNode;
}): ReactElement => {
  const tone = noticeTones[toneOf(notice)];
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [notice]);
  return (
    <p
      ref={ref}
      id={id}
      role={notice.kind === "alert" ? "alert" : "status"}
      tabIndex={-1}
      className={`flex items-start gap-2.5 rounded-[12px] border p-3.5 font-body text-sm leading-5 font-semibold outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${tone.box} ${className}`}
    >
      <span className={`${tone.icon} mt-px size-[18px] shrink-0`} aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
};

/** The notice of a redirect, below the top bar of a private page. */
export const NoticeMessage = ({
  notice,
  locale,
}: {
  readonly notice: Notice | null;
  readonly locale: Locale;
}): ReactElement | null =>
  notice === null ? null : (
    <div className="content-product px-5 pt-5 sm:px-6">
      <NoticeCard id="monitoring-notice" notice={notice}>
        {noticeText(notice.key, locale)}
      </NoticeCard>
    </div>
  );
