import type { ReactElement, ReactNode } from "react";
import { ArrowLink } from "../atoms/arrow-link.tsx";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { cx } from "../lib/cx.ts";
import { Card, type CardProps } from "./card.tsx";

type HeadingSize = "md" | "lg" | "xl";
type HeadingLevel = "h2" | "h3";

export type NavCardProps = Omit<
  CardProps,
  "children" | "title" | "actions" | "footer" | "icon" | "arrow" | "linkLabel" | "size" | "tag"
> & {
  readonly label?: string | undefined;
  readonly icon?: string | undefined;
  readonly heading: string;
  readonly headingLevel?: HeadingLevel | undefined;
  readonly headingSize?: HeadingSize | undefined;
  /** Uses the neutral editorial card. */
  readonly editorial?: boolean | undefined;
  readonly children?: ReactNode;
};

const headingSizes: Readonly<Record<HeadingSize, string>> = {
  md: "text-3xl",
  lg: "text-4xl leading-tight",
  xl: "text-5xl leading-tight",
};

const NavCardLabel = ({
  icon,
  label,
  editorial,
}: {
  readonly icon: string | undefined;
  readonly label: string | undefined;
  readonly editorial: boolean;
}): ReactElement | null => {
  const eyebrow =
    label === undefined ? null : (
      <Eyebrow as="span" tone="muted">
        {label}
      </Eyebrow>
    );
  if (icon === undefined) {
    return eyebrow;
  }
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <span
        className={cx(
          "flex items-center justify-center size-9 rounded-xl shrink-0",
          editorial ? "bg-primary/10 text-primary" : "bg-current/12 text-current",
        )}
      >
        <span className={cx(icon, "size-5")} aria-hidden="true" />
      </span>
      {eyebrow}
    </div>
  );
};

/** A navigation card with a small label, a large heading and an arrow link. */
export const NavCard = ({
  label,
  icon,
  heading,
  headingLevel = "h3",
  headingSize = "lg",
  variant = "coral",
  editorial = false,
  surface = null,
  href,
  children,
  ...rest
}: NavCardProps): ReactElement => {
  const Heading = headingLevel;
  return (
    <Card
      variant={editorial ? "default" : variant}
      surface={surface === null && editorial ? "default" : surface}
      arrow={false}
      linkLabel={heading}
      {...(href === undefined ? {} : { href })}
      {...rest}
    >
      <div className="flex items-start justify-between gap-3 mb-3">
        <NavCardLabel icon={icon} label={label} editorial={editorial} />
        {href !== undefined && <ArrowLink className="card-icon-animate group-hover:scale-125" />}
      </div>
      <Heading
        className={cx(
          editorial ? "text-editorial-heading" : "text-display",
          "transition-transform duration-300 ease-out",
          "group-hover:translate-x-1",
          headingSizes[headingSize],
        )}
      >
        {heading}
      </Heading>
      {children !== undefined && children !== null && (
        <div className="mt-3 text-sm text-current/80">{children}</div>
      )}
    </Card>
  );
};
