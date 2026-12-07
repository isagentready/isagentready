import { useState, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from "react";
import { cx } from "../lib/cx.ts";

export type ExpandableProps = Omit<ComponentPropsWithoutRef<"div">, "className" | "children"> & {
  /** The unique id. The trigger, the chevron and the panel derive their ids from it. */
  readonly id: string;
  /** Starts expanded. */
  readonly open?: boolean | undefined;
  readonly className?: string | undefined;
  /** The header that is always visible and toggles the panel. */
  readonly trigger: ReactNode;
  readonly children: ReactNode;
};

/** An expand and collapse panel. A CSS grid row animates the height. */
export const Expandable = ({
  id,
  open = false,
  className,
  trigger,
  children,
  ...rest
}: ExpandableProps): ReactElement => {
  const [expanded, setExpanded] = useState(open);
  return (
    <div className={className} {...rest}>
      <button
        id={`${id}-trigger`}
        type="button"
        className="w-full flex items-center justify-between gap-3 cursor-pointer group/trigger"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded ? "true" : "false"}
        aria-controls={`${id}-content`}
      >
        <div className="flex-1 min-w-0 text-left">{trigger}</div>
        <span
          id={`${id}-chevron`}
          className={cx(
            "ph-caret-down size-4 shrink-0 opacity-40 transition-transform duration-200",
            "group-hover/trigger:opacity-60",
            expanded && "rotate-180",
          )}
        />
      </button>
      <div
        id={`${id}-content`}
        className={cx("expandable-panel", expanded && "expandable-open")}
        role="region"
        aria-labelledby={`${id}-trigger`}
      >
        <div className="expandable-inner">
          <div>{children}</div>
        </div>
      </div>
    </div>
  );
};
