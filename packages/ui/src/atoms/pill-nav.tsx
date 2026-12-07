import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { Link } from "../lib/link.tsx";

export type PillNavItem = {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly icon?: string | undefined;
};

/**
 * `pills`: separate pills for a filter with many items, for example the industries.
 * `segmented`: one track with the active item raised, for a switch between a few views.
 */
type PillNavVariant = "pills" | "segmented";

export type PillNavProps = Omit<ComponentPropsWithoutRef<"nav">, "className" | "children"> & {
  readonly items: ReadonlyArray<PillNavItem>;
  readonly active?: string | null | undefined;
  /** The accessible name of the navigation. */
  readonly label?: string | undefined;
  /**
   * The `aria-current` value of the active item. `page` (the default): the link leads to the
   * shown page. `true`: the item is the current one of the set, but its link leads to another
   * page (for example the parent list of a filtered view).
   */
  readonly activeCurrent?: "page" | "true" | undefined;
  readonly variant?: PillNavVariant | undefined;
  readonly className?: string | undefined;
};

const containers: Readonly<Record<PillNavVariant, string>> = {
  // Below `sm` the pills stay on one row that scrolls. From `sm` up, they wrap.
  pills: cx(
    "flex flex-nowrap gap-1.5 overflow-x-auto overscroll-x-contain p-1 -m-1 pr-8",
    "[scrollbar-width:thin] [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]",
    "sm:flex-wrap sm:overflow-visible sm:pr-1 sm:[mask-image:none]",
  ),
  // A switch has few items, so it wraps at every width: no item hides outside the screen.
  segmented: "inline-flex flex-wrap gap-1 p-1 rounded-3xl bg-base-content/5",
};

const items: Readonly<
  Record<PillNavVariant, readonly [base: string, active: string, rest: string]>
> = {
  pills: [
    "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 h-7 text-xs font-medium whitespace-nowrap",
    "bg-primary text-primary-content shadow-[0_0_12px_-3px_oklch(from_var(--color-primary)_l_c_h_/_0.5)]",
    "bg-base-content/[0.04] text-base-content/65 hover:bg-base-content/[0.08] hover:text-base-content/85",
  ],
  segmented: [
    "inline-flex items-center gap-2 rounded-full px-4 min-h-9 text-sm",
    "bg-base-100 text-base-content font-medium shadow-sm",
    "text-base-content/65 hover:text-base-content/85 hover:bg-base-content/[0.04]",
  ],
};

/**
 * A navigation of links with one active item: a category filter (`pills`) or a switch between
 * a few views (`segmented`). The active item has `aria-current`.
 */
export const PillNav = ({
  items: entries,
  active = null,
  label,
  id = "pill-nav",
  activeCurrent = "page",
  variant = "pills",
  className,
  ...rest
}: PillNavProps): ReactElement => {
  const [base, activeClass, restClass] = items[variant];
  return (
    <nav className={cx(containers[variant], className)} aria-label={label} id={id} {...rest}>
      {entries.map((item) => (
        <Link
          key={item.id}
          href={item.href}
          className={cx(
            base,
            "transition-all duration-200",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
            item.id === active ? activeClass : restClass,
          )}
          aria-current={item.id === active ? activeCurrent : undefined}
        >
          {item.icon !== undefined && (
            <span className={cx(item.icon, variant === "pills" ? "text-xs" : "size-4")} />
          )}
          {item.label}
        </Link>
      ))}
    </nav>
  );
};
