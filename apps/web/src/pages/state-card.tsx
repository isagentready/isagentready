import { Link } from "@isagentready/ui/link";
import type { ReactElement, ReactNode } from "react";

type StateTone = "neutral" | "high" | "mid" | "low";

const tones: Readonly<Record<StateTone, string>> = {
  neutral: "border-border bg-base-200",
  high: "border-score-high/40 bg-score-high-tint",
  mid: "border-score-mid/60 bg-score-mid-tint",
  low: "border-score-low/40 bg-score-low-tint",
};

/** `small` is for a notice between other cards. */
const sizes = {
  normal: { heading: "text-lg leading-6", text: "text-sm leading-[21px]" },
  small: { heading: "text-base leading-[22px]", text: "text-[13px] leading-[19px]" },
} as const;

/** A card that says what happened and gives a way back: an empty list, a notice or an outage. */
export const StateCard = ({
  id,
  tone = "neutral",
  size = "normal",
  heading: Heading = "h2",
  title,
  description,
  className = "",
  children,
}: {
  readonly id?: string | undefined;
  readonly tone?: StateTone | undefined;
  readonly size?: keyof typeof sizes | undefined;
  /** `p` is for a notice that is not a section of the page. */
  readonly heading?: "h1" | "h2" | "p" | undefined;
  readonly title: string;
  readonly description: ReactNode;
  readonly className?: string | undefined;
  /** The actions, as `StateAction`. */
  readonly children?: ReactNode;
}): ReactElement => (
  <div
    id={id}
    className={`flex flex-col items-start gap-[10px] rounded-[20px] border p-6 ${tones[tone]} ${className}`}
  >
    <Heading
      className={`font-body font-bold tracking-normal text-base-content ${sizes[size].heading}`}
    >
      {title}
    </Heading>
    <p className={`${tone === "mid" ? "text-base-content" : "text-muted"} ${sizes[size].text}`}>
      {description}
    </p>
    {children !== undefined && <div className="mt-1.5 flex flex-wrap gap-2">{children}</div>}
  </div>
);

const actions = {
  primary: "bg-primary text-primary-content",
  outline: "text-base-content shadow-[inset_0_0_0_1px_var(--field-border)]",
} as const;

/** A link of a state card. The pill is 32 pixels high; its click area is 44 pixels high. */
export const StateAction = ({
  href,
  variant = "primary",
  children,
}: {
  readonly href: string;
  readonly variant?: keyof typeof actions | undefined;
  readonly children: string;
}): ReactElement => (
  <Link
    href={href}
    className={`relative rounded-full px-[14px] py-2 text-[13px] font-semibold leading-4 after:absolute after:inset-x-0 after:-inset-y-1.5 hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${actions[variant]}`}
  >
    {children}
  </Link>
);
