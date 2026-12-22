import { m } from "@isagentready/i18n";
import type { CompareResult } from "@isagentready/rankings-page/compare-model";
import type { ReactElement, ReactNode } from "react";
import { cx } from "../scan/cx.ts";
import { outcome } from "./outcome.ts";

/** The focus ring of the controls of this page. */
export const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** The small mono capitals of the legends and the table heads. */
export const LABEL = "font-mono text-[10px] uppercase leading-3 tracking-[0.08em]";

const buttons = {
  primary: "bg-primary text-primary-content hover:brightness-105",
  outline: "text-base-content shadow-[inset_0_0_0_1px_var(--field-border)] hover:bg-base-content/5",
} as const;

export const SubmitButton = ({
  variant = "primary",
  arrow = false,
  children,
}: {
  readonly variant?: keyof typeof buttons | undefined;
  readonly arrow?: boolean | undefined;
  readonly children: string;
}): ReactElement => (
  <button
    type="submit"
    className={cx(
      "flex h-12 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full px-[18px] text-sm font-semibold leading-[18px]",
      FOCUS,
      buttons[variant],
    )}
  >
    {children}
    {arrow && <span className="ph-arrow-right-bold size-[13px]" aria-hidden="true" />}
  </button>
);

/** One color, or equal parts of each color that a site has in the bars. */
export const Swatch = ({ tones }: { readonly tones: ReadonlyArray<string> }): ReactElement => (
  <span
    className={cx(
      "flex h-[10px] shrink-0 overflow-hidden rounded-[3px]",
      tones.length > 1 ? "w-5" : "w-[10px]",
    )}
    aria-hidden="true"
  >
    {tones.map((tone) => (
      <span key={tone} className={cx("flex-1", tone)} />
    ))}
  </span>
);

/** The colors of each site in the bars of a section. */
export const SiteLegend = ({
  view,
  tones,
}: {
  readonly view: CompareResult;
  readonly tones: readonly [a: ReadonlyArray<string>, b: ReadonlyArray<string>];
}): ReactElement => (
  <ul className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
    {[view.a, view.b].map((side, index) => (
      <li key={side.domain} className="flex min-w-0 items-center gap-1.5">
        <Swatch tones={tones[index] ?? []} />
        <span className={cx(LABEL, "max-w-[260px] truncate font-medium text-muted")}>
          {side.domain}
        </span>
      </li>
    ))}
  </ul>
);

const pills = {
  high: "bg-score-high-tint font-bold text-score-high-text",
  neutral: "bg-base-300 font-semibold text-muted",
} as const;

const Pill = ({
  tone,
  className,
  children,
}: {
  readonly tone: keyof typeof pills;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}): ReactElement => (
  <span
    className={cx(
      "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-[9px] py-1 font-mono text-[10px] uppercase leading-[13px] tracking-[0.08em]",
      pills[tone],
      className,
    )}
  >
    {children}
  </span>
);

/**
 * The difference of two scores from the side of site A: `+8` when A leads, `−8` when B leads.
 * The full sentence is for a screen reader.
 */
export const Difference = ({
  view,
  a,
  b,
  none,
  format,
  className,
}: {
  readonly view: CompareResult;
  readonly a: number | null;
  readonly b: number | null;
  /** The text for a pair without two scores. */
  readonly none: string;
  readonly format: (points: number) => string;
  /** The classes of the pill when site A leads. */
  readonly className: string;
}): ReactElement => {
  const lead = outcome(a, b);
  const count = Math.abs((a ?? 0) - (b ?? 0));
  if (lead === "none" || lead === "tie") {
    return <Pill tone="neutral">{lead === "tie" ? m.web_tie_06679133() : none}</Pill>;
  }
  return (
    <Pill tone={lead === "a" ? "high" : "neutral"} className={lead === "a" ? className : undefined}>
      <span aria-hidden="true">{`${lead === "a" ? "+" : "−"}${format(count)}`}</span>
      <span className="sr-only">
        {m.default_domain_leads_by_points_pts_c00408ad({
          domain: view[lead].domain,
          points: String(count),
        })}
      </span>
    </Pill>
  );
};

/** A bar on the scale of 0 to 100. The number stands next to it. */
export const Bar = ({
  score,
  tone,
  className,
}: {
  readonly score: number;
  readonly tone: string;
  readonly className?: string | undefined;
}): ReactElement => (
  <span
    className={cx("flex h-2 overflow-hidden rounded-full bg-base-300", className)}
    aria-hidden="true"
  >
    <span className={cx("block h-2 rounded-full", tone)} style={{ width: `${score}%` }} />
  </span>
);
