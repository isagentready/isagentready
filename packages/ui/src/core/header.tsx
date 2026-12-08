import type { ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";

/**
 * The top offset of the title. A page with a breadcrumb below the navigation, such as a blog
 * post, starts its title below the breadcrumb.
 */
type Offset = "default" | "breadcrumb";

const offsets: Readonly<Record<Offset, string>> = {
  default: "pt-10 sm:pt-16",
  breadcrumb: "pt-20 sm:pt-24",
};

export type PageHeaderProps = {
  readonly offset?: Offset | undefined;
  /** The id of the `h1`, for `aria-labelledby` of the page section. */
  readonly id?: string | undefined;
  /**
   * A short line above the title, for example a back link or an eyebrow. It sits in the top
   * space of the header, so the title starts at the same offset on each page.
   */
  readonly kicker?: ReactNode;
  /** The introduction below the title. */
  readonly lead?: ReactNode;
  /** Extra content below the lead, for example a date or a version badge. */
  readonly meta?: ReactNode;
  /** Buttons next to the title from the `sm` width, and below the title on a phone. */
  readonly actions?: ReactNode;
  readonly className?: string | undefined;
  /** The title. */
  readonly children: ReactNode;
};

const isPresent = (node: ReactNode): boolean =>
  node !== undefined && node !== null && node !== false;

/**
 * The header of a content page: one top offset, one title size and one lead size for each
 * content page. The top offset is part of the header, so the page section has no top padding.
 */
export const PageHeader = ({
  offset = "default",
  id,
  kicker,
  lead,
  meta,
  actions,
  className,
  children,
}: PageHeaderProps): ReactElement => (
  <header
    data-page-header=""
    className={cx(
      "relative",
      offsets[offset],
      isPresent(actions) && "flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between",
      className,
    )}
  >
    {isPresent(kicker) && (
      <div className="absolute inset-x-0 top-2 flex items-center sm:top-6">{kicker}</div>
    )}
    <div className="min-w-0">
      <h1 id={id} className="text-editorial-heading text-4xl sm:text-5xl">
        {children}
      </h1>
      {isPresent(lead) && (
        <p className="mt-4 max-w-2xl text-lg leading-relaxed text-base-content/80">{lead}</p>
      )}
      {isPresent(meta) && <div className="mt-3">{meta}</div>}
    </div>
    {isPresent(actions) && <div className="flex-none">{actions}</div>}
  </header>
);

export type HeaderProps = {
  readonly subtitle?: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
};

/** A page header with a title, an optional subtitle and actions. */
export const Header = ({ subtitle, actions, children }: HeaderProps): ReactElement => (
  <header className={cx(isPresent(actions) && "flex items-center justify-between gap-6", "pb-4")}>
    <div>
      <h1 className="text-lg font-semibold leading-8">{children}</h1>
      {isPresent(subtitle) && <p className="text-sm text-base-content/70">{subtitle}</p>}
    </div>
    <div className="flex-none">{actions}</div>
  </header>
);
