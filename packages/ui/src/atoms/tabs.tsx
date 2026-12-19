import {
  useEffect,
  useId,
  useRef,
  type ComponentPropsWithoutRef,
  type ReactElement,
  type ReactNode,
} from "react";
import { tabNavigation } from "../hooks/tab-navigation.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";

export type Tab = {
  readonly id: string;
  readonly label?: string | undefined;
  readonly icon?: string | undefined;
  /** Overrides the default icon size class. */
  readonly iconClass?: string | undefined;
  readonly badge?: string | undefined;
  /** A small colored dot before the label, as a background class. */
  readonly dot?: string | undefined;
  readonly ariaLabel?: string | undefined;
};

type Mode = "tabs" | "toggle";
type Variant = "default" | "pill" | "underline" | "chip";
type Size = "sm" | "md";

export type TabsProps = Omit<
  ComponentPropsWithoutRef<"div">,
  "className" | "children" | "onChange"
> & {
  readonly tabs: ReadonlyArray<Tab>;
  /** `tabs` is a tablist that controls panels. `toggle` is a radio group for filters and switches. */
  readonly mode: Mode;
  /** The accessible name of the group. */
  readonly ariaLabel: string;
  /** The id of the active tab. */
  readonly active?: string | null | undefined;
  /** The DOM attribute that holds the active value on the client, for example `data-theme`. */
  readonly activeAttr?: string | undefined;
  /** The selector of the element that holds `activeAttr`, for example `html`. */
  readonly activeSelector?: string | undefined;
  readonly variant?: Variant | undefined;
  readonly size?: Size | undefined;
  /** Wraps items onto multiple rows on narrow viewports instead of clipping. */
  readonly wrap?: boolean | undefined;
  /** Called with the tab id on a click. A tab bar without it leaves the clicks to a parent. */
  readonly onChange?: ((tab: string) => void) | undefined;
  readonly className?: string | undefined;
};

const containers: Readonly<Record<Variant, string>> = {
  default: "overflow-x-auto scrollbar-none gap-1 bg-base-content/5 rounded-full p-1",
  pill: "overflow-x-auto scrollbar-none gap-2 p-1 -m-1",
  underline: "overflow-x-auto scrollbar-none gap-[22px] border-b border-border",
  chip: "flex-wrap gap-1.5",
};

const containerClasses = (variant: Variant, wrap: boolean): string =>
  variant === "default" && wrap
    ? "flex-wrap sm:flex-nowrap sm:overflow-x-auto scrollbar-none gap-1 bg-base-content/5 rounded-2xl sm:rounded-full p-1"
    : containers[variant];

const sizeClasses = (variant: Variant, size: Size): string => {
  if (variant === "chip") {
    return size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-xs";
  }
  if (variant === "underline") {
    return "py-2.5 text-sm leading-[18px] pointer-coarse:min-h-11";
  }
  return size === "sm" ? "px-3 py-1.5 text-sm" : "px-4 py-2 text-sm";
};

const iconSizes: Readonly<Record<Size, string>> = { sm: "size-3.5", md: "size-4" };

// These variants style the state from the ARIA attribute, so a client behaviour can change the
// active item without a new render.
const ariaStyled: Readonly<Record<Exclude<Variant, "pill">, Readonly<Record<Mode, string>>>> = {
  default: {
    tabs: "relative z-1 rounded-full text-base-content/65 not-aria-selected:hover:text-base-content/85 aria-selected:text-base-content aria-selected:font-medium",
    toggle:
      "relative z-1 rounded-full text-base-content/65 not-aria-checked:hover:text-base-content/85 aria-checked:text-base-content aria-checked:font-medium",
  },
  chip: {
    tabs: "min-h-11 rounded-full font-medium bg-base-content/[0.06] hover:bg-base-content/[0.1] aria-selected:bg-primary/15 aria-selected:text-primary",
    toggle:
      "min-h-11 rounded-full font-medium bg-base-content/[0.06] hover:bg-base-content/[0.1] aria-checked:bg-primary/15 aria-checked:text-primary",
  },
  underline: {
    tabs: "border-b-2 border-transparent font-medium text-muted not-aria-selected:hover:border-base-content/20 not-aria-selected:hover:text-base-content aria-selected:border-base-content aria-selected:font-semibold aria-selected:text-base-content",
    toggle:
      "border-b-2 border-transparent font-medium text-muted not-aria-checked:hover:border-base-content/20 not-aria-checked:hover:text-base-content aria-checked:border-base-content aria-checked:font-semibold aria-checked:text-base-content",
  },
};

const pillClasses = (active: boolean): string =>
  active
    ? "bg-primary text-primary-content rounded-full font-medium"
    : "text-base-content/65 rounded-full hover:text-base-content hover:bg-base-content/[0.08]";

const variantClasses = (variant: Variant, mode: Mode, active: boolean): string =>
  variant === "pill" ? pillClasses(active) : ariaStyled[variant][mode];

const badgeClasses = (variant: Variant, active: boolean): string => {
  if (!active) {
    return "bg-base-content/10 text-base-content/75";
  }
  return variant === "pill"
    ? "bg-primary-content/20 text-primary-content"
    : "bg-primary/15 text-success-strong";
};

export const tabButtonId = (tabsId: string, tab: string): string => `${tabsId}-tab-${tab}`;
export const tabPanelId = (tabsId: string, tab: string): string => `${tabsId}-panel-${tab}`;

type TabButtonProps = {
  readonly tab: Tab;
  readonly tabsId: string;
  readonly mode: Mode;
  readonly variant: Variant;
  readonly size: Size;
  readonly active: boolean;
  readonly onChange: ((tab: string) => void) | undefined;
};

/** The ARIA role and state of a tab of a tablist, or of a radio of a radio group. */
const roleAttributes = (
  mode: Mode,
  tabsId: string,
  tabId: string,
  active: boolean,
): Readonly<Record<string, string | boolean | undefined>> =>
  mode === "tabs"
    ? {
        role: "tab",
        id: tabButtonId(tabsId, tabId),
        "aria-controls": tabPanelId(tabsId, tabId),
        "aria-selected": active,
      }
    : { role: "radio", "aria-checked": active };

const TabContent = ({
  tab,
  variant,
  size,
  active,
}: Pick<TabButtonProps, "tab" | "variant" | "size" | "active">): ReactElement => (
  <>
    {tab.dot !== undefined && (
      <span className={cx("size-1.5 rounded-full shrink-0 ring-1 ring-white", tab.dot)} />
    )}
    {tab.icon !== undefined && <span className={cx(tab.icon, tab.iconClass ?? iconSizes[size])} />}
    {tab.label !== undefined && <span>{tab.label}</span>}
    {tab.badge !== undefined && (
      <span
        className={cx(
          "text-xs font-bold tabular-nums rounded-full px-1.5 py-0.5",
          badgeClasses(variant, active),
        )}
      >
        {tab.badge}
      </span>
    )}
  </>
);

const TabButton = ({
  tab,
  tabsId,
  mode,
  variant,
  size,
  active,
  onChange,
}: TabButtonProps): ReactElement => (
  <button
    type="button"
    {...roleAttributes(mode, tabsId, tab.id, active)}
    aria-label={tab.ariaLabel}
    tabIndex={active ? 0 : -1}
    onClick={onChange === undefined ? undefined : () => onChange(tab.id)}
    data-value={tab.id}
    className={cx(
      "inline-flex items-center gap-2 shrink-0 cursor-pointer whitespace-nowrap",
      "focus-visible:outline-2 focus-visible:outline-focus-ring",
      variant === "pill" ? "focus-visible:outline-offset-2" : "focus-visible:-outline-offset-2",
      "transition-colors duration-200",
      sizeClasses(variant, size),
      variantClasses(variant, mode, active),
    )}
  >
    <TabContent tab={tab} variant={variant} size={size} active={active} />
  </button>
);

/**
 * A horizontal bar of choices. `mode="tabs"` is a tablist that controls the panels of `TabPanel`.
 * `mode="toggle"` is a radio group. Both use a roving tabindex: the arrow keys, Home and End move
 * the focus and activate the focused item.
 */
export const Tabs = ({
  tabs,
  mode,
  ariaLabel,
  active = null,
  activeAttr,
  activeSelector,
  variant = "default",
  size = "md",
  wrap = false,
  onChange,
  id,
  className,
  ...rest
}: TabsProps): ReactElement => {
  const ref = useRef<HTMLDivElement>(null);
  const generatedId = `tabs-${useId()}`;
  const tabsId = id ?? generatedId;
  useEffect(() => mountOn(ref, tabNavigation), [active]);
  return (
    <div
      ref={ref}
      className={cx("relative flex items-center", containerClasses(variant, wrap), className)}
      role={mode === "tabs" ? "tablist" : "radiogroup"}
      aria-label={ariaLabel}
      id={tabsId}
      data-observe-attr={activeAttr}
      data-observe-el={activeSelector}
      {...rest}
    >
      {variant === "default" && (
        <div
          data-tab-indicator=""
          className={cx(
            "segmented-indicator",
            "absolute top-1 bottom-1 w-0 rounded-full opacity-0 pointer-events-none",
            "bg-white shadow-[0_1px_3px_oklch(0%_0_0/0.1),0_0_0_0.5px_oklch(0%_0_0/0.06)]",
            "will-change-[left,width]",
          )}
          aria-hidden="true"
        />
      )}
      {tabs.map((tab) => (
        <TabButton
          key={tab.id}
          tab={tab}
          tabsId={tabsId}
          mode={mode}
          variant={variant}
          size={size}
          active={tab.id === active}
          onChange={onChange}
        />
      ))}
    </div>
  );
};

export type TabPanelProps = Omit<ComponentPropsWithoutRef<"div">, "className" | "children"> & {
  /** The id of the tab bar. */
  readonly tabsId: string;
  /** The id of the tab that controls this panel. */
  readonly tab: string;
  readonly active?: boolean | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
};

/** The panel of one tab of a `Tabs` bar in `tabs` mode. An inactive panel is hidden. */
export const TabPanel = ({
  tabsId,
  tab,
  active = false,
  className,
  children,
  ...rest
}: TabPanelProps): ReactElement => (
  <div
    id={tabPanelId(tabsId, tab)}
    role="tabpanel"
    aria-labelledby={tabButtonId(tabsId, tab)}
    hidden={!active}
    className={cx(!active && "hidden", className)}
    {...rest}
  >
    {children}
  </div>
);
