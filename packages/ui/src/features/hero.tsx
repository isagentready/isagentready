import type { HTMLAttributes, ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";

type Size = "md" | "lg";

export type HeroProps = Omit<HTMLAttributes<HTMLElement>, "className" | "children" | "title"> & {
  readonly size?: Size | undefined;
  /** Uses the content width and the sentence-case heading. */
  readonly editorial?: boolean | undefined;
  readonly className?: string | undefined;
  readonly title: ReactNode;
  readonly subtitle?: ReactNode;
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

/** The hero of a page with a heading, a subtitle and a call to action. */
export const Hero = ({
  size = "md",
  editorial = false,
  className,
  title,
  subtitle,
  children,
  ...rest
}: HeroProps): ReactElement => (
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
    </h1>
    {subtitle !== undefined && subtitle !== null && (
      <p className={cx("text-current/80 max-w-2xl mx-auto leading-relaxed", subtitles[size])}>
        {subtitle}
      </p>
    )}
    <div className={cx("relative", actions[size])}>{children}</div>
  </section>
);
