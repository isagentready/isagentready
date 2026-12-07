import type { HTMLAttributes, ReactElement, ReactNode } from "react";
import { Badge } from "../atoms/badge.tsx";
import { DisplayHeading } from "../atoms/display-heading.tsx";
import { Card } from "../cards/card.tsx";
import { cx } from "../lib/cx.ts";

export type CtaCardProps = Omit<HTMLAttributes<HTMLElement>, "className" | "children" | "title"> & {
  readonly badgeIcon: string;
  readonly badgeText: string;
  readonly title: string;
  readonly description: string;
  readonly headingLevel?: "h2" | "h3" | undefined;
  /** Uses the elevated editorial surface. */
  readonly editorial?: boolean | undefined;
  readonly className?: string | undefined;
  /** Optional list items in the left column. */
  readonly features?: ReactNode;
  /** The interactive content of the right column. */
  readonly action: ReactNode;
};

/** A split card with a badge, a heading, features and an action. */
export const CtaCard = ({
  badgeIcon,
  badgeText,
  title,
  description,
  headingLevel = "h2",
  editorial = false,
  className,
  features,
  action,
  ...rest
}: CtaCardProps): ReactElement => (
  <section className={cx("relative", className)} {...rest}>
    {!editorial && (
      <div
        className="absolute inset-x-0 -inset-y-8 bg-[radial-gradient(ellipse_70%_50%_at_50%_50%,oklch(75%_0.17_170/0.06),transparent)] pointer-events-none"
        aria-hidden="true"
      />
    )}
    <Card size="lg" surface={editorial ? "elevated" : null} className="relative">
      <div className="grid grid-cols-1 md:grid-cols-5 gap-8 md:gap-12">
        <div className="md:col-span-3 space-y-5">
          <Badge variant="outline" icon={badgeIcon}>
            {badgeText}
          </Badge>
          <DisplayHeading level={headingLevel} size="sm" editorial={editorial}>
            {title}
          </DisplayHeading>
          <p className="text-base-content/65 leading-relaxed">{description}</p>
          {features}
        </div>
        <div className="md:col-span-2 min-w-0 flex flex-col justify-center">{action}</div>
      </div>
    </Card>
  </section>
);
