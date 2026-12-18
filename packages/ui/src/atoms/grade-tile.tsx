import type { ReactElement } from "react";
import { cx } from "../lib/cx.ts";

export type GradeTileSize = "xs" | "sm" | "md" | "row";

export type GradeTileProps = {
  /** The letter grade. `null` is a result without a score. */
  readonly grade: string | null;
  readonly size?: GradeTileSize | undefined;
  readonly className?: string | undefined;
};

const sizes: Readonly<Record<GradeTileSize, string>> = {
  xs: "size-5 rounded-[5px] text-[10px]",
  row: "size-[26px] rounded-[7px] text-[13px]",
  sm: "size-7 rounded-[8px] text-[15px]",
  md: "size-[30px] rounded-[9px] text-[15px]",
};

const highTint = "border-score-high bg-score-high-tint text-score-high-text";
const mid = "border-score-mid bg-score-mid-tint text-score-mid-text";
const low = "border-score-low bg-score-low-tint text-score-low-text";

const tones: Readonly<Record<string, string>> = {
  A: "border-score-high bg-score-high text-[#06231c]",
  B: highTint,
  C: mid,
  D: low,
  F: low,
};

/** The square tile with a letter grade. Only the best grade has a solid fill. */
export const GradeTile = ({ grade, size = "md", className }: GradeTileProps): ReactElement => (
  <span
    className={cx(
      "inline-flex shrink-0 items-center justify-center border font-display font-extrabold leading-none",
      sizes[size],
      tones[grade?.slice(0, 1) ?? ""] ?? "border-[var(--field-border)] bg-base-300 text-muted",
      className,
    )}
  >
    {grade ?? <span aria-hidden="true">?</span>}
  </span>
);
