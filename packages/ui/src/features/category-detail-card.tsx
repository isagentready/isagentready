import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { Badge } from "../atoms/badge.tsx";
import { Card } from "../cards/card.tsx";
import { cx } from "../lib/cx.ts";
import { categoryIcon, type CardVariant } from "../lib/helpers.tsx";

type Category = "discovery" | "search" | "semantics" | "protocols" | "security";

export type CategoryDetailCardProps = Omit<
  ComponentPropsWithoutRef<"div">,
  "className" | "children" | "title"
> & {
  readonly category: Category;
  /** The weight label, for example `30%`. */
  readonly weight: string;
  readonly icon?: string | undefined;
  readonly title: string;
  readonly description: string;
  readonly checkpoints?: ReadonlyArray<string> | undefined;
  /** `lg` for a featured card, `md` for a standard card. */
  readonly heading?: "md" | "lg" | undefined;
  readonly className?: string | undefined;
};

const variants: Readonly<Record<Category, CardVariant>> = {
  discovery: "coral",
  search: "teal",
  semantics: "cyan",
  protocols: "violet",
  security: "gold",
};

/** A colored card that explains one scanner category. */
export const CategoryDetailCard = ({
  category,
  weight,
  icon,
  title,
  description,
  checkpoints = [],
  heading = "lg",
  className,
  ...rest
}: CategoryDetailCardProps): ReactElement => (
  <Card variant={variants[category]} size="lg" className={cx("h-full", className)} {...rest}>
    <div className="flex items-start justify-between mb-4">
      <Badge
        variant="outline"
        className={
          category === "protocols" ? "!text-white !ring-white/30" : "!text-ink !ring-ink/30"
        }
      >
        {weight}
      </Badge>
      <span
        className={cx(icon ?? categoryIcon(category), "size-7 opacity-80")}
        aria-hidden="true"
      />
    </div>
    <h3 className={cx("text-display mb-3", heading === "md" ? "text-xl" : "text-3xl")}>{title}</h3>
    <p className="text-sm text-current/80 leading-relaxed">{description}</p>
    {checkpoints.length > 0 && (
      <ul className="mt-5 space-y-1.5">
        {checkpoints.map((checkpoint) => (
          <li key={checkpoint} className="flex items-center gap-2.5 text-sm text-current/80">
            <span className="ph-check-circle-fill size-4 opacity-70 shrink-0" />
            {checkpoint}
          </li>
        ))}
      </ul>
    )}
  </Card>
);
