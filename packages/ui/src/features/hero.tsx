import type { HTMLAttributes, ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";

type Size = "md" | "lg";
type Layout = "default" | "paper";

export type HeroProps = Omit<HTMLAttributes<HTMLElement>, "className" | "children" | "title"> & {
  readonly size?: Size | undefined;
  /** Uses the content width and the sentence-case heading. */
  readonly editorial?: boolean | undefined;
  /** The Paper hero wash with a title column and an optional aside column. */
  readonly layout?: Layout | undefined;
  readonly className?: string | undefined;
  readonly title: ReactNode;
  /** The accented head of the title, for example the audience of the page. */
  readonly accent?: ReactNode | undefined;
  readonly subtitle?: ReactNode;
  /** The right column of a Paper hero, for example the latest scans. */
  readonly aside?: ReactNode | undefined;
  /** The trust row below the call to action of a Paper hero. */
  readonly trust?: ReactNode | undefined;
  /** The call to action, for example a scan form. */
  readonly children: ReactNode;
};

const containers: Readonly<Record<Size, readonly [editorial: string, legacy: string]>> = {
  md: ["content-product py-16 md:py-24", "max-w-3xl py-16 md:py-24"],
  lg: ["content-product pt-12 pb-20 sm:py-28 md:py-40", "max-w-4xl py-28 md:py-40"],
};
const headings: Readonly<Record<Size, string>> = {
  md: "text-4xl md:text-5xl lg:text-6xl",
  // On a phone, the side padding keeps the title off the screen edges.
  lg: "text-5xl md:text-6xl lg:text-7xl relative px-2 sm:px-0 text-balance",
};
const subtitles: Readonly<Record<Size, string>> = {
  md: "mt-6 text-lg",
  lg: "mt-6 text-lg md:text-xl relative",
};
const actions: Readonly<Record<Size, string>> = { md: "mt-8", lg: "mt-10" };

const paperTitleClass =
  "font-display text-[44px] font-extrabold leading-[1.03] tracking-[-0.025em] text-balance text-base-content sm:text-5xl lg:text-[64px]";

/** The hero of a page with a heading, a subtitle and a call to action. */
export const Hero = ({
  size = "md",
  editorial = false,
  layout = "default",
  className,
  title,
  accent,
  subtitle,
  aside,
  trust,
  children,
  ...rest
}: HeroProps): ReactElement => {
  if (layout === "paper") {
    return (
      <div className="paper-hero-wash w-full">
        <section
          className={cx(
            "content-product relative mx-auto px-4 pb-16 pt-10 sm:px-6 sm:pb-20 sm:pt-16 lg:pb-[88px] lg:pt-[84px]",
            className,
          )}
          {...rest}
        >
          <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-[52px]">
            <div className="flex min-w-0 flex-col">
              <h1 className={paperTitleClass}>
                {title}
                {accent !== undefined && accent !== null && (
                  <span className="text-primary">{accent}</span>
                )}
              </h1>
              {subtitle !== undefined && subtitle !== null && (
                <p className="mt-6 max-w-[640px] text-[19px] leading-[1.55] text-muted">
                  {subtitle}
                </p>
              )}
              <div className="mt-8 sm:mt-10">{children}</div>
              {trust !== undefined && trust !== null && trust}
            </div>
            {aside !== undefined && aside !== null && <div className="min-w-0">{aside}</div>}
          </div>
        </section>
      </div>
    );
  }
  return (
    <section
      className={cx(
        "relative mx-auto text-center px-4",
        containers[size][editorial ? 0 : 1],
        className,
      )}
      {...rest}
    >
      {size === "lg" && !editorial && (
        <div
          className="absolute -top-24 inset-x-0 bottom-0 bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,oklch(75%_0.17_170/0.06),transparent)] pointer-events-none"
          aria-hidden="true"
        />
      )}
      <h1
        className={cx(
          editorial ? "text-editorial-heading" : "text-display",
          "leading-tight",
          headings[size],
        )}
      >
        {title}
        {accent !== undefined && accent !== null && <span className="text-primary">{accent}</span>}
      </h1>
      {subtitle !== undefined && subtitle !== null && (
        <p className={cx("text-current/80 max-w-2xl mx-auto leading-relaxed", subtitles[size])}>
          {subtitle}
        </p>
      )}
      <div className={cx("relative", actions[size])}>{children}</div>
    </section>
  );
};
