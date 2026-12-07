import { m } from "@isagentready/i18n";
import type { ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";
import { Eyebrow } from "./eyebrow.tsx";

type CalloutType = "note" | "tip" | "important" | "warning";

export type CalloutProps = {
  readonly type?: CalloutType | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
};

const styles: Readonly<
  Record<
    CalloutType,
    {
      readonly background: string;
      readonly accent: string;
      readonly icon: string;
      readonly label: () => string;
    }
  >
> = {
  note: {
    background: "bg-info/15",
    accent: "text-info-strong",
    icon: "ph-info-bold",
    label: m.default_note_fc3326d3,
  },
  tip: {
    background: "bg-success/15",
    accent: "text-success-strong",
    icon: "ph-lightbulb-bold",
    label: m.default_tip_39182f9c,
  },
  important: {
    background: "bg-accent/15",
    accent: "text-accent-strong",
    icon: "ph-star-bold",
    label: m.default_important_9b640b9b,
  },
  warning: {
    background: "bg-warning/15",
    accent: "text-warning-strong",
    icon: "ph-warning-bold",
    label: m.default_warning_20093515,
  },
};

/** An admonition block with an icon, a label and a body. */
export const Callout = ({ type = "note", className, children }: CalloutProps): ReactElement => {
  const style = styles[type];
  return (
    <div role="note" className={cx("my-7 rounded-box bg-base-content/[0.04] px-5 py-4", className)}>
      <div className="flex items-center gap-3.5 mb-1.5">
        <div
          className={cx(
            "shrink-0 flex items-center justify-center size-7 rounded-full",
            style.background,
          )}
        >
          <span className={cx(style.icon, "text-sm", style.accent)} />
        </div>
        <Eyebrow tone="inherit" className={style.accent}>
          {style.label()}
        </Eyebrow>
      </div>
      <div className="text-[0.9375rem] [&_p:last-child]:mb-0">{children}</div>
    </div>
  );
};
