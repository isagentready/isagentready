/**
 * The text blocks of an article in the article type scale: the paragraphs, the headings, the
 * lists, the notes and the number tiles. `mdx-components.tsx` gives them to the posts.
 */
import { m } from "@isagentready/i18n";
import { AlertCard, type AlertCardProps } from "@isagentready/ui/cards/alert-card";
import type { ReactElement, ReactNode } from "react";

type BlockProps = { readonly className?: string | undefined; readonly children: ReactNode };

/** The type of the article column. A nested block keeps its own size. */
export const articleBody = [
  "text-base leading-[26px] text-base-content/85 sm:text-lg sm:leading-[30px] sm:text-base-content",
  "[&_strong]:font-semibold [&_strong]:text-base-content",
].join(" ");

export const ArticleText = ({ className = "", children }: BlockProps): ReactElement => (
  <p className={`mb-5 sm:mb-6 ${className}`}>{children}</p>
);

const headings = {
  h2: "mt-9 mb-4 text-[26px] leading-[31px] tracking-[-0.015em] font-display font-bold sm:mt-10 sm:mb-6 sm:text-[32px] sm:leading-[38px] sm:font-extrabold sm:tracking-[-0.02em]",
  h3: "mt-7 mb-4 text-[22px] leading-7 font-display font-bold tracking-[-0.01em] sm:mt-8 sm:text-2xl sm:leading-[30px]",
} as const;

export const ArticleHeading = ({
  level: Tag,
  id,
  className = "",
  children,
}: BlockProps & {
  readonly level: keyof typeof headings;
  readonly id?: string | undefined;
}): ReactElement => (
  <Tag id={id} className={`scroll-mt-28 text-base-content ${headings[Tag]} ${className}`}>
    {children}
  </Tag>
);

export const ArticleList = ({
  type: Tag = "ul",
  className = "",
  children,
}: BlockProps & { readonly type?: "ul" | "ol" | undefined }): ReactElement => (
  <Tag
    className={`mb-5 space-y-2 pl-6 marker:text-muted sm:mb-6 ${Tag === "ul" ? "list-disc" : "list-decimal"} ${className}`}
  >
    {children}
  </Tag>
);

type CalloutType = "note" | "tip" | "important" | "warning";

type Tone = {
  readonly box: string;
  readonly icon: string;
  readonly label: () => string;
};

const tones: Readonly<Record<CalloutType, Tone>> = {
  note: {
    box: "border-border bg-base-200",
    icon: "ph-info text-muted",
    label: m.default_note_fc3326d3,
  },
  tip: {
    box: "border-primary/20 bg-score-high-tint",
    icon: "ph-lightbulb text-primary",
    label: m.default_tip_39182f9c,
  },
  important: {
    box: "border-score-mid-text/20 bg-score-mid-tint",
    icon: "ph-warning-circle text-score-mid-text",
    label: m.default_important_9b640b9b,
  },
  warning: {
    box: "border-score-mid-text/20 bg-score-mid-tint",
    icon: "ph-warning text-score-mid-text",
    label: m.default_warning_20093515,
  },
};

/** A note next to the text. The tint and the icon show the type, and a hidden label names it. */
export const ArticleCallout = ({
  type = "note",
  className = "",
  children,
}: BlockProps & { readonly type?: CalloutType | undefined }): ReactElement => {
  const tone = tones[type];
  return (
    <div
      role="note"
      className={`my-6 flex gap-3 rounded-[12px] border px-5 py-[18px] text-base leading-[26px] text-base-content [&_p:last-child]:mb-0 ${tone.box} ${className}`}
    >
      <span className={`mt-[3px] size-5 shrink-0 ${tone.icon}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <span className="sr-only">{`${tone.label()}: `}</span>
        {children}
      </div>
    </div>
  );
};

type StatVariant = "default" | "coral" | "gold" | "teal";

const statTones: Readonly<Record<StatVariant, readonly [box: string, value: string]>> = {
  default: ["border border-border bg-base-200", ""],
  coral: ["bg-score-low-tint", "text-score-low-text"],
  gold: ["bg-score-mid-tint", "text-score-mid-text"],
  teal: ["bg-score-high-tint", "text-score-high-text"],
};

/** A number with its label and its meaning. The posts set count-up values, which it ignores. */
export const ArticleStat = ({
  label,
  value,
  variant = "default",
  secondaryText,
}: {
  readonly label: string;
  readonly value: string;
  readonly variant?: StatVariant | undefined;
  readonly secondaryText?: string | undefined;
}): ReactElement => {
  const [box, color] = statTones[variant];
  return (
    <div className={`flex flex-col gap-2 rounded-[16px] p-5 text-base-content ${box}`}>
      <p className="font-mono text-[11px] leading-[14px] font-medium tracking-[0.06em] text-muted uppercase">
        {label}
      </p>
      <p
        className={`font-display text-[30px] leading-[34px] font-extrabold tracking-[-0.02em] sm:text-4xl sm:leading-10 ${color}`}
      >
        {value}
      </p>
      {secondaryText !== undefined && (
        <p className="text-[13px] leading-[18px] text-muted">{secondaryText}</p>
      )}
    </div>
  );
};

/** An icon card of a post on the warm surface of the article. */
export const ArticleAlertCard = (props: AlertCardProps): ReactElement => (
  <AlertCard editorial surface="default" {...props} />
);
