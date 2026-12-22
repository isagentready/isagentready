/**
 * The shared parts of the private pages (monitoring and paid audits): the page wash, the buttons
 * and the surfaces of the Paper design.
 */
import { Link } from "@isagentready/ui/link";
import type { ComponentPropsWithoutRef, CSSProperties, ReactElement, ReactNode } from "react";

const washGlows = (radius: number): string =>
  `radial-gradient(circle ${radius}px at 10% 0% in oklab, #37b9b42e 0%, #00000000 100%), radial-gradient(circle ${radius}px at 90% 4% in oklab, #fdcd502e 0%, #00000000 100%)`;

const washBase =
  "linear-gradient(in oklab 180deg, var(--color-base-300) 0%, var(--color-base-100) 100%)";

/**
 * - `page`: two glows on the plain page color (audits).
 * - `hero`: the glows on a fade from the darker page tone (monitoring entry and setup).
 * - `bar`: the fade ends directly below the navigation (dashboards). The band follows the height of
 *   the header, so it never cuts through the page title on a tablet.
 */
const washes = {
  page: { backgroundImage: washGlows(616) },
  hero: { backgroundImage: `${washGlows(600)}, ${washBase}` },
  bar: {
    backgroundImage: `${washGlows(442)}, ${washBase}`,
    backgroundSize: "100% calc(var(--app-header-height) + var(--wash-bar-gap, 0px))",
    backgroundRepeat: "no-repeat",
  },
} as const satisfies Readonly<Record<string, CSSProperties>>;

/** The page background. It starts behind the floating navigation. A phone shows the plain color. */
export const PageWash = ({
  tone,
  children,
}: {
  readonly tone: keyof typeof washes;
  readonly children: ReactNode;
}): ReactElement => (
  <div
    className="-mt-[var(--app-header-height)] pt-[var(--app-header-height)] max-sm:bg-none! lg:[--wash-bar-gap:20px]"
    style={washes[tone]}
  >
    {children}
  </div>
);

const buttonTones = {
  primary: "bg-primary font-bold text-primary-content hover:brightness-110",
  outline:
    "border border-base-content/15 font-semibold text-base-content hover:border-base-content/35",
  strong:
    "border border-[var(--field-border)] font-bold text-base-content hover:border-base-content/60",
  accent: "border border-primary font-bold text-primary hover:bg-primary/8",
  danger: "bg-score-low-text font-bold text-base-200 hover:brightness-110",
  ink: "bg-ink font-semibold text-ink-content hover:bg-ink/90",
  quiet:
    "font-semibold text-muted underline decoration-1 underline-offset-2 hover:text-base-content",
  onInk: "bg-score-high font-bold text-[#06231c] hover:brightness-105",
  onPrimary: "bg-primary-content font-bold text-primary hover:bg-primary-content/90",
} as const;

const buttonSizes = {
  sm: "min-h-9 gap-1.5 px-3.5 py-2 text-[13px] leading-4 pointer-coarse:min-h-11",
  row: "min-h-10 gap-1.5 px-4 text-sm leading-[18px] pointer-coarse:min-h-11",
  md: "min-h-11 gap-2 px-[18px] text-sm leading-[18px]",
  lg: "min-h-[50px] gap-2 px-6 py-[15px] text-base leading-5",
} as const;

type ActionProps = {
  readonly tone?: keyof typeof buttonTones | undefined;
  readonly size?: keyof typeof buttonSizes | undefined;
  readonly shape?: "pill" | "field" | undefined;
  readonly icon?: string | undefined;
  readonly trailingIcon?: string | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
};

const actionClass = ({ tone = "primary", size = "md", shape = "pill", className }: ActionProps) =>
  [
    "inline-flex cursor-pointer items-center justify-center text-center font-body transition-[filter,background-color,border-color] duration-200",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
    "disabled:cursor-not-allowed disabled:border-transparent disabled:bg-base-300 disabled:font-semibold disabled:text-muted disabled:hover:brightness-100",
    buttonTones[tone],
    buttonSizes[size],
    shape === "pill" ? "rounded-full" : "rounded-[12px]",
    className ?? "",
  ].join(" ");

const ActionContent = ({ size = "md", icon, trailingIcon, children }: ActionProps) => {
  const iconSize = size === "lg" ? "size-[17px]" : "size-3.5";
  return (
    <>
      {icon !== undefined && <span className={`${icon} ${iconSize} shrink-0`} aria-hidden="true" />}
      <span>{children}</span>
      {trailingIcon !== undefined && (
        <span className={`${trailingIcon} ${iconSize} shrink-0`} aria-hidden="true" />
      )}
    </>
  );
};

/** A button of a private page. */
export const ActionButton = ({
  tone,
  size,
  shape,
  icon,
  trailingIcon,
  className,
  children,
  ...rest
}: ActionProps & Omit<ComponentPropsWithoutRef<"button">, keyof ActionProps>): ReactElement => (
  <button {...rest} className={actionClass({ tone, size, shape, className, children })}>
    <ActionContent size={size} icon={icon} trailingIcon={trailingIcon}>
      {children}
    </ActionContent>
  </button>
);

/** A link with the form of `ActionButton`. */
export const ActionLink = ({
  tone,
  size,
  shape,
  icon,
  trailingIcon,
  className,
  children,
  href,
  ...rest
}: ActionProps &
  Omit<ComponentPropsWithoutRef<"a">, keyof ActionProps | "href"> & {
    readonly href: string;
  }): ReactElement => (
  <Link {...rest} href={href} className={actionClass({ tone, size, shape, className, children })}>
    <ActionContent size={size} icon={icon} trailingIcon={trailingIcon}>
      {children}
    </ActionContent>
  </Link>
);

/** The underlined text link of the private pages. */
export const inlineLinkClass =
  "rounded-sm font-body font-bold text-primary underline decoration-1 underline-offset-2 hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** The surface of a section card. */
export const cardClass = "rounded-[20px] border border-border bg-base-200";

/** The surface of an input: white on the light theme, the page color on the dark theme. */
export const fieldSurface = "bg-white dark:bg-base-100";

/** The small mono line of the design. */
export const monoLine = "font-mono text-[11px] leading-[14px]";

const pillTones = {
  high: "border-score-high/65 bg-score-high-tint text-score-high-text",
  mid: "border-score-mid/60 bg-score-mid-tint text-score-mid-text",
  low: "border-score-low/50 bg-score-low-tint text-score-low-text",
  neutral: "border-transparent bg-base-300 text-base-content",
  quiet: "border-transparent bg-base-300 text-muted",
} as const;

export type PillTone = keyof typeof pillTones;

/** A mono status pill. The text is upper case by style, so a screen reader reads words. */
export const StatusPill = ({
  tone,
  plain = false,
  className = "",
  children,
}: {
  readonly tone: PillTone;
  /** Without a border, for a pill in the corner of a card. */
  readonly plain?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}): ReactElement => (
  <span
    className={`inline-flex shrink-0 items-center justify-center rounded-full border px-2 py-[3px] text-center font-mono text-[10px] font-semibold uppercase leading-3 tracking-[0.08em] ${pillTones[tone]} ${plain ? "border-transparent!" : ""} ${className}`}
  >
    {children}
  </span>
);

/** The title of a card of the private pages. */
export const sectionTitle =
  "font-display text-[22px] leading-7 font-bold tracking-[-0.01em] text-balance text-base-content";

/** A page with one card in the middle: a link confirmation, a locked page or an outage. */
export const CardPage = ({
  headingId,
  banner,
  children,
}: {
  readonly headingId: string;
  /** A notice above the card. */
  readonly banner?: ReactNode;
  readonly children: ReactNode;
}): ReactElement => (
  <PageWash tone="hero">
    {banner}
    <section
      aria-labelledby={headingId}
      className="grid min-h-[calc(100svh-6rem)] place-items-center px-5 py-10 font-body text-base-content sm:px-8 sm:py-16"
    >
      <div className="flex w-full max-w-[480px] flex-col gap-3.5 rounded-[20px] border border-border bg-base-200 p-5 sm:p-6">
        {children}
      </div>
    </section>
  </PageWash>
);

/** The actions at the bottom of a card, below a line. */
export const CardActions = ({ children }: { readonly children: ReactNode }): ReactElement => (
  <div className="mt-2 flex flex-wrap items-center gap-2.5 border-t border-border pt-4">
    {children}
  </div>
);
