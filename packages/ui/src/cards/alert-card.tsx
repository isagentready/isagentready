import type { ReactElement, ReactNode } from "react";
import { ArrowLink } from "../atoms/arrow-link.tsx";
import { cx } from "../lib/cx.ts";
import { Card, type CardProps } from "./card.tsx";

type IconColor = "default" | "coral" | "teal" | "gold" | "warning" | "error";
type HeadingLevel = "h1" | "h2" | "h3";

export type AlertCardProps = Omit<
  CardProps,
  "children" | "title" | "actions" | "footer" | "icon" | "arrow" | "linkLabel" | "size" | "tag"
> & {
  readonly icon?: string | undefined;
  readonly iconColor?: IconColor | undefined;
  readonly title: string;
  readonly description?: string | undefined;
  /** Uses the neutral surface and the sentence-case heading. */
  readonly editorial?: boolean | undefined;
  readonly headingLevel?: HeadingLevel | undefined;
  readonly children?: ReactNode;
};

const iconStyles: Readonly<Record<IconColor, readonly [background: string, text: string]>> = {
  default: ["bg-current/10", "text-current"],
  coral: ["bg-error/15", "text-error"],
  teal: ["bg-primary/15", "text-primary"],
  gold: ["bg-warning/15", "text-warning"],
  warning: ["bg-warning/20", "text-warning"],
  error: ["bg-error/20", "text-error"],
};

/** A notification card with an icon circle, a title and a description. */
export const AlertCard = ({
  icon,
  iconColor = "gold",
  title,
  description,
  editorial = false,
  headingLevel = "h3",
  surface = null,
  href,
  children,
  ...rest
}: AlertCardProps): ReactElement => {
  const [background, text] = iconStyles[iconColor];
  const linked = href !== undefined;
  const Heading = headingLevel;
  return (
    <Card
      surface={surface === null && editorial ? "default" : surface}
      arrow={false}
      linkLabel={title}
      {...(linked ? { href } : {})}
      {...rest}
    >
      <div className="flex items-center gap-3">
        {icon !== undefined && (
          <div
            className={cx(
              "shrink-0 flex items-center justify-center size-10 rounded-full",
              linked && "card-icon-animate group-hover:scale-110",
              background,
            )}
          >
            <span className={cx(icon, "size-5", text)} />
          </div>
        )}
        <Heading
          className={cx(
            editorial ? "text-editorial-heading text-lg" : "text-card-title",
            "leading-snug flex-1 min-w-0",
          )}
        >
          {title}
        </Heading>
        {linked && <ArrowLink />}
      </div>
      {description !== undefined && (
        <p className="mt-3 text-sm text-current/80 leading-relaxed">{description}</p>
      )}
      {children !== undefined && children !== null && <div className="mt-3">{children}</div>}
    </Card>
  );
};
