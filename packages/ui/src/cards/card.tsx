import { m } from "@isagentready/i18n";
import type { HTMLAttributes, ReactElement, ReactNode } from "react";
import { ArrowLink } from "../atoms/arrow-link.tsx";
import { cx } from "../lib/cx.ts";
import {
  cardChartFill,
  cardDataTheme,
  cardHoverClass,
  cardVariantClasses,
  type CardVariant,
} from "../lib/helpers.tsx";
import { Link } from "../lib/link.tsx";

export type CardSize = "none" | "sm" | "md" | "lg";
export type CardSurface = "default" | "elevated" | "inverse";

export type CardProps = Omit<HTMLAttributes<HTMLElement>, "className" | "children" | "title"> & {
  readonly variant?: CardVariant | undefined;
  readonly size?: CardSize | undefined;
  /** A neutral editorial surface. Without it, the card uses the variant colors. */
  readonly surface?: CardSurface | null | undefined;
  /** The element of the card, so it keeps the semantics of the content. */
  readonly tag?: "div" | "section" | "article" | "aside" | "li" | "details" | undefined;
  /** The Phosphor icon of the header. */
  readonly icon?: string | undefined;
  /** Shows the arrow link of a linked card. False when the content places its own arrow. */
  readonly arrow?: boolean | undefined;
  /** The accessible label of the overlay link. */
  readonly linkLabel?: string | undefined;
  /** The card is a link when `href` is set. A link covers the whole card. */
  readonly href?: string | undefined;
  /** The `open` state of a `details` card. */
  readonly open?: boolean | undefined;
  readonly className?: string | undefined;
  readonly title?: ReactNode;
  readonly actions?: ReactNode;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
};

const paddings: Readonly<Record<CardSize, string | null>> = {
  none: null,
  sm: "p-4",
  md: "p-6",
  lg: "p-4 sm:p-8",
};
const iconSizes: Readonly<Record<CardSize, string>> = {
  none: "size-5",
  sm: "size-5",
  md: "size-6",
  lg: "size-7",
};

const variantClass = (variant: CardVariant, surface: CardSurface | null): string => {
  if (variant !== "default" || surface === null) {
    return cardVariantClasses(variant);
  }
  return surface === "inverse" ? "bg-base-300 text-base-content shadow-xl" : "text-base-content";
};

/** The inverse surface takes the dark theme tokens in both themes, so nested tokens keep their contrast. */
const cardTheme = (variant: CardVariant, surface: CardSurface | null): string | undefined =>
  variant === "default" && surface === "inverse" ? "dark" : cardDataTheme(variant);

const surfaceClass = (variant: CardVariant, surface: CardSurface | null): string | null =>
  variant === "default" && (surface === "default" || surface === "elevated")
    ? `surface-${surface}`
    : null;

const isPresent = (node: ReactNode): boolean =>
  node !== undefined && node !== null && node !== false;

type HeaderProps = Pick<CardProps, "icon" | "title" | "actions"> & {
  readonly size: CardSize;
  readonly linked: boolean;
};

const CardHeader = ({ icon, title, actions, size, linked }: HeaderProps): ReactElement => (
  <div className="flex items-start justify-between gap-3 mb-4">
    <div className="flex items-center gap-3 min-w-0">
      {icon !== undefined && (
        <span className={cx("shrink-0 opacity-80 card-icon-animate", icon, iconSizes[size])} />
      )}
      {isPresent(title) && <h3 className="text-card-title">{title}</h3>}
    </div>
    <div className="flex items-center gap-2 shrink-0">
      {actions}
      {linked && <ArrowLink />}
    </div>
  </div>
);

const linkedClasses = (variant: CardVariant): ReadonlyArray<string> => [
  "group cursor-pointer card-transition",
  cardHoverClass(variant),
];

const cardClass = (
  variant: CardVariant,
  size: CardSize,
  surface: CardSurface | null,
  linked: boolean,
  className: string | undefined,
): string =>
  cx(
    "rounded-[1.25rem] relative overflow-hidden",
    ...(linked ? linkedClasses(variant) : []),
    paddings[size],
    variantClass(variant, surface),
    surfaceClass(variant, surface),
    linked && "motion-reduce:!transition-none",
    className,
  );

/** The link that covers the card. */
const OverlayLink = ({
  href,
  label,
}: {
  readonly href: string;
  readonly label: string;
}): ReactElement => (
  <Link
    href={href}
    className="absolute inset-0 z-10 rounded-[inherit] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
    aria-label={label}
  >
    <span className="sr-only">{label}</span>
  </Link>
);

const dataSurface = (variant: CardVariant, surface: CardSurface | null): CardSurface | undefined =>
  variant === "default" && surface !== null ? surface : undefined;

/** The overlay link and the header of a card, when the card has them. */
const CardTop = ({
  href,
  linkLabel,
  arrow,
  icon,
  title,
  actions,
  size,
}: Pick<CardProps, "href" | "linkLabel" | "icon" | "title" | "actions"> & {
  readonly arrow: boolean;
  readonly size: CardSize;
}): ReactElement => {
  const arrowLink = href !== undefined && arrow;
  const header = isPresent(title) || isPresent(actions) || arrowLink;
  return (
    <>
      {href !== undefined && (
        <OverlayLink href={href} label={linkLabel ?? m.default_navigate_2a23d498()} />
      )}
      {header && (
        <CardHeader icon={icon} title={title} actions={actions} size={size} linked={arrowLink} />
      )}
    </>
  );
};

const CardFooter = ({ footer }: { readonly footer: ReactNode }): ReactElement | null =>
  isPresent(footer) ? <div className="mt-4 pt-4 border-t border-current/10">{footer}</div> : null;

/** The base container of the bento grid, with an optional header, footer and overlay link. */
export const Card = ({
  variant = "default",
  size = "md",
  surface = null,
  tag: Tag = "div",
  icon,
  arrow = true,
  linkLabel,
  href,
  className,
  title,
  actions,
  footer,
  children,
  ...rest
}: CardProps): ReactElement => (
  <Tag
    data-theme={cardTheme(variant, surface)}
    data-card-fill={cardChartFill(variant)}
    data-surface={dataSurface(variant, surface)}
    className={cardClass(variant, size, surface, href !== undefined, className)}
    {...rest}
  >
    <CardTop
      href={href}
      linkLabel={linkLabel}
      arrow={arrow}
      icon={icon}
      title={title}
      actions={actions}
      size={size}
    />
    {children}
    <CardFooter footer={footer} />
  </Tag>
);
