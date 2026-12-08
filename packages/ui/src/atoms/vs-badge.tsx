import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import { cx } from "../lib/cx.ts";

export type VsBadgeProps = {
  readonly size?: "sm" | "md" | undefined;
  readonly className?: string | undefined;
};

/** A circular "VS" badge between two compared items. */
export const VsBadge = ({ size = "md", className }: VsBadgeProps): ReactElement => (
  <div
    className={cx(
      "rounded-full bg-base-100 flex items-center justify-center",
      "shadow-xl ring-1 ring-base-content/8",
      size === "sm" ? "size-11" : "size-14",
      className,
    )}
  >
    <span
      className={cx(
        "font-display font-extrabold tracking-tight text-base-content/65",
        size === "sm" ? "text-sm" : "text-base",
      )}
    >
      {m.default_vs_67545be4()}
    </span>
  </div>
);
