import type { HTMLAttributes, ReactElement, ReactNode } from "react";
import { Badge } from "../atoms/badge.tsx";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { cx } from "../lib/cx.ts";
import { linkify } from "../lib/helpers.tsx";

export type NextFixScore = { readonly label: string; readonly value: number };

export type NextFixCardProps = Omit<
  HTMLAttributes<HTMLElement>,
  "className" | "children" | "title"
> & {
  /** The label above the title, for example "Fix this next". */
  readonly eyebrow: string;
  readonly title: string;
  readonly priority: "high" | "medium";
  readonly priorityLabel: string;
  /** Where the fix belongs, for example the category label. */
  readonly context?: string | null | undefined;
  readonly evidence?: string | null | undefined;
  readonly recommendation?: string | null | undefined;
  /** The score now and after the fix. Without them, the card shows no score box. */
  readonly before?: NextFixScore | null | undefined;
  readonly after?: NextFixScore | null | undefined;
  readonly className?: string | undefined;
  /** More detail, for example the fix steps. */
  readonly children?: ReactNode;
  /** An action row at the bottom edge of the card, for example the install command of the skills. */
  readonly action?: ReactNode;
};

/** The score now and after the fix, in one compact box. */
const ScoreChange = ({
  before,
  after,
}: {
  readonly before: NextFixScore;
  readonly after: NextFixScore;
}): ReactElement => (
  <div
    data-score-change=""
    className="flex shrink-0 items-center gap-3 self-start rounded-2xl bg-base-100/70 px-4 py-2.5"
  >
    <div>
      <Eyebrow>{before.label}</Eyebrow>
      <p className="text-score text-2xl tabular-nums">{before.value}</p>
    </div>
    <span className="ph-arrow-right-bold size-4 text-base-content/40" aria-hidden="true" />
    <div>
      <Eyebrow tone="success">{after.label}</Eyebrow>
      <p className="text-score text-2xl text-success tabular-nums">{after.value}</p>
    </div>
  </div>
);

const present = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined && value !== "";

/** The evidence and the recommendation, when the issue has them. */
const Summary = ({
  evidence,
  recommendation,
}: {
  readonly evidence: string | null | undefined;
  readonly recommendation: string | null | undefined;
}): ReactElement | null =>
  present(evidence) || present(recommendation) ? (
    <div className="space-y-2 text-sm">
      {present(evidence) && <p className="break-words text-base-content/75">{linkify(evidence)}</p>}
      {present(recommendation) && <p className="break-words">{linkify(recommendation)}</p>}
    </div>
  ) : null;

/** The action row at the bottom edge of the card: it cancels the padding of the card. */
const ActionRow = ({ action }: { readonly action: ReactNode }): ReactElement | null =>
  action === null || action === undefined ? null : (
    <div data-next-fix-action="" className="-mx-5 -mb-5 sm:-mx-6 sm:-mb-6">
      {action}
    </div>
  );

/**
 * The first action of an action plan. The header holds the title and the
 * score now and after the fix; the evidence, the recommendation and the
 * steps use the full width below it.
 */
export const NextFixCard = ({
  eyebrow,
  title,
  priority,
  priorityLabel,
  context,
  evidence,
  recommendation,
  before,
  after,
  className,
  children,
  action,
  ...rest
}: NextFixCardProps): ReactElement => (
  <article
    data-next-fix=""
    className={cx(
      "space-y-4 overflow-hidden rounded-[1.25rem] border border-primary/25 bg-primary/[0.04] p-5 sm:p-6",
      className,
    )}
    {...rest}
  >
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <Eyebrow tone="primary">{eyebrow}</Eyebrow>
          <Badge variant={priority === "high" ? "coral" : "gold"} size="sm">
            {priorityLabel}
          </Badge>
          {present(context) && <span className="text-xs text-base-content/65">{context}</span>}
        </div>
        <h3 className="font-display text-xl font-bold">{title}</h3>
      </div>
      {before !== null && before !== undefined && after !== null && after !== undefined && (
        <ScoreChange before={before} after={after} />
      )}
    </div>
    <Summary evidence={evidence} recommendation={recommendation} />
    {children}
    <ActionRow action={action} />
  </article>
);

export type TopFix = {
  readonly id: string;
  /** The anchor of the fix in the action plan. */
  readonly href: string;
  readonly title: string;
  /** Where the fix belongs, for example the category label. */
  readonly context?: string | null | undefined;
  /** The gain as text, for example "+17 pts". `null` when the gain is not known. */
  readonly gain: string | null;
};

export type TopFixListProps = Omit<HTMLAttributes<HTMLElement>, "className" | "children"> & {
  /** The label above the list, for example "Fix these first". */
  readonly eyebrow: string;
  readonly fixes: ReadonlyArray<TopFix>;
  /** The link to the full action plan. Without it, the list shows no link. */
  readonly more?: { readonly href: string; readonly label: string } | null | undefined;
  readonly className?: string | undefined;
};

/**
 * The first fixes of an action plan, each with its gain, as a numbered list of
 * links into the plan. A report shows it next to the score, so the first
 * screen tells the visitor what to fix.
 */
export const TopFixList = ({
  eyebrow,
  fixes,
  more,
  className,
  ...rest
}: TopFixListProps): ReactElement => (
  <section
    data-top-fixes=""
    className={cx(
      "flex flex-col rounded-[1.25rem] border border-base-content/10 bg-base-200/65 p-5 sm:p-6",
      className,
    )}
    {...rest}
  >
    <Eyebrow as="h3">{eyebrow}</Eyebrow>
    <ol className="mt-2 divide-y divide-base-content/[0.08]">
      {fixes.map((fix, index) => (
        <li key={fix.id} data-top-fix={fix.id}>
          <a
            href={fix.href}
            className="group/fix -mx-2 flex min-h-11 items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-base-content/[0.04] focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <span
              className="flex size-7 shrink-0 items-center justify-center rounded-md bg-base-content/[0.07] text-xs font-bold tabular-nums"
              aria-hidden="true"
            >
              {index + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-3 font-semibold leading-snug break-words group-hover/fix:underline">
                {fix.title}
              </span>
              {present(fix.context) && (
                <span className="mt-0.5 block text-xs text-base-content/70">{fix.context}</span>
              )}
            </span>
            {fix.gain !== null && (
              <span
                data-gain=""
                className="shrink-0 text-sm font-bold whitespace-nowrap text-success tabular-nums"
              >
                {fix.gain}
              </span>
            )}
          </a>
        </li>
      ))}
    </ol>
    {more !== null && more !== undefined && (
      <a
        href={more.href}
        className="mt-auto inline-flex min-h-11 items-center gap-1.5 self-start pt-2 text-sm font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        {more.label}
        <span className="ph-arrow-down-bold size-3.5" aria-hidden="true" />
      </a>
    )}
  </section>
);
