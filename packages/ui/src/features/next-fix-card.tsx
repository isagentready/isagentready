import { m } from "@isagentready/i18n";
import {
  useEffect,
  useId,
  useRef,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
} from "react";
import { CopyMessage } from "../atoms/copy-button.tsx";
import { copyToClipboard } from "../hooks/copy-to-clipboard.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";
import { linkify } from "../lib/helpers.tsx";
import { CodeLines } from "./code-lines.tsx";

type Priority = "high" | "medium";

const priorityLabel = (priority: Priority): string =>
  priority === "high" ? m.web_high_priority_2c4f1e31() : m.web_medium_priority_b5f0556c();

/** A score with its grade, before or after the fix. */
type NextFixScore = { readonly score: number; readonly grade: string | null };

export type NextFixEstimate = {
  readonly before: NextFixScore;
  readonly after: NextFixScore;
  /** The gain as text, for example "+18 pts". `null` when the rounded score does not change. */
  readonly gain: string | null;
  /** The points of the category before and after the fix. */
  readonly category: {
    readonly label: string;
    readonly before: number;
    readonly after: number;
    readonly max: number;
  } | null;
};

export type NextFixVerification = {
  readonly command: string | null;
  /** What the command shows after the fix. */
  readonly note: string | null;
};

export type NextFixCardProps = Omit<
  HTMLAttributes<HTMLElement>,
  "className" | "children" | "title"
> & {
  readonly title: string;
  readonly priority: Priority;
  /** Where the fix belongs, for example the category and the checkpoint. */
  readonly context: string | null;
  /** What to change, then what the scan found. */
  readonly description: ReadonlyArray<string>;
  /** The code of the fix with its kind, for example "robots.txt". */
  readonly code: { readonly title: string; readonly text: string } | null;
  /** The score now and after the fix. Without it, the card shows no score. */
  readonly estimate: NextFixEstimate | null;
  readonly verification: NextFixVerification | null;
  /** The rescan action next to the copy button of the command. */
  readonly rescan?: ReactNode;
  readonly className?: string | undefined;
  /** More detail below the code, for example the fix steps. */
  readonly children?: ReactNode;
};

const percentOf = (value: number, max: number): number =>
  max <= 0 ? 0 : Math.min(Math.max((value / max) * 100, 0), 100);

/** The bar of the category: the points now, then the points that the fix adds. */
const CategoryProgress = ({
  category,
}: {
  readonly category: NonNullable<NextFixEstimate["category"]>;
}): ReactElement => {
  const before = percentOf(category.before, category.max);
  const after = percentOf(category.after, category.max);
  return (
    <div className="mt-4 flex w-full flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] leading-[18px] text-muted">{category.label}</span>
        <span className="font-mono text-[11px] font-semibold leading-[14px] text-base-content">
          {`${category.before} → ${category.after} / ${category.max}`}
        </span>
      </div>
      <div
        className="flex h-1.5 w-full shrink-0 overflow-hidden rounded-full bg-base-content/12"
        aria-hidden="true"
      >
        <span className="h-full bg-[#8a90f0]" style={{ width: `${before}%` }} />
        <span className="h-full bg-primary" style={{ width: `${after - before}%` }} />
      </div>
    </div>
  );
};

const gradeChange = ({ before, after }: NextFixEstimate): string | null => {
  if (before.grade === null || after.grade === null) return null;
  return before.grade === after.grade
    ? m.web_grade_grade_8a4e1938({ grade: before.grade })
    : `${m.web_grade_grade_8a4e1938({ grade: before.grade })} → ${after.grade}`;
};

/** The score now and the estimated score after the fix. */
const EstimatePanel = ({ estimate }: { readonly estimate: NextFixEstimate }): ReactElement => {
  const grades = gradeChange(estimate);
  const number = "text-score text-[64px] leading-[90%] tracking-[-0.04em]";
  return (
    <div
      data-score-change=""
      className="flex w-full flex-col rounded-[18px] border border-border bg-base-300 p-[22px]"
    >
      <p className="text-sm font-semibold leading-[18px] text-base-content">
        {m.web_estimate_if_fixed_not_yet_measured_1c2276af()}
      </p>
      <p className="mt-4 flex items-center gap-3.5">
        <span className={cx(number, "text-muted")}>
          <span className="sr-only">{`${m.web_now_838cadfd()} `}</span>
          {estimate.before.score}
        </span>
        <span
          className="ph-arrow-right-bold size-[26px] shrink-0 text-primary"
          aria-hidden="true"
        />
        <span className={cx(number, "text-primary")}>
          <span className="sr-only">{`${m.web_after_the_fix_9f2c27bb()} `}</span>
          {estimate.after.score}
        </span>
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        {estimate.gain !== null && (
          <span className="inline-flex shrink-0 items-center rounded-full bg-primary/15 px-[9px] py-1 font-mono text-[11px] font-bold uppercase leading-[14px] tracking-[0.08em] text-primary">
            {m.web_est_points_376cae37({ points: estimate.gain })}
          </span>
        )}
        {grades !== null && (
          <span className="text-sm font-semibold leading-[18px] text-base-content">{grades}</span>
        )}
      </div>
      {estimate.category !== null && (
        <>
          <div className="mt-[18px] h-px w-full shrink-0 bg-border" />
          <CategoryProgress category={estimate.category} />
        </>
      )}
    </div>
  );
};

/** The copy button of the verification command. */
const CopyCommandButton = ({ command }: { readonly command: string }): ReactElement => {
  const ref = useRef<HTMLButtonElement>(null);
  const id = `copy-btn-${useId()}`;
  useEffect(() => mountOn(ref, copyToClipboard), []);
  return (
    <>
      <button
        ref={ref}
        id={id}
        type="button"
        data-copy-text={command}
        data-copy-success={m.default_command_copied_6727b774()}
        data-copy-failure={m.default_could_not_copy_command_6592a397()}
        className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-base-content/22 px-3.5 py-2 text-[13px] font-semibold leading-[17px] text-base-content transition-colors hover:bg-base-content/[0.06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
      >
        <span className="ph-copy-bold size-3.5 shrink-0" data-copy-icon="" aria-hidden="true" />
        <span
          className="ph-check-bold hidden size-3.5 shrink-0 text-primary"
          data-check-icon=""
          aria-hidden="true"
        />
        {m.default_copy_command_191b6e3f()}
      </button>
      <CopyMessage />
    </>
  );
};

/** How to check the fix after a deploy. */
const VerifyPanel = ({
  verification,
  rescan,
}: {
  readonly verification: NextFixVerification;
  readonly rescan: ReactNode;
}): ReactElement => (
  <div
    data-verify=""
    className="flex w-full flex-col rounded-[18px] border border-border bg-base-200 p-5"
  >
    <p className="flex items-center gap-2 text-[15px] font-bold leading-[18px] text-base-content">
      <span className="ph-terminal-bold size-[15px] shrink-0 text-primary" aria-hidden="true" />
      {m.web_verify_the_fix_60d98116()}
    </p>
    <p className="mt-1.5 text-[13px] leading-[150%] text-muted">
      {[m.web_run_this_after_you_deploy_428b31fa(), verification.note]
        .filter((text) => text !== null)
        .join(" ")}
    </p>
    {verification.command !== null && (
      <pre
        tabIndex={0}
        className="mt-3 w-full whitespace-pre-wrap break-words rounded-[14px] border border-border bg-base-100 px-4 py-3 font-mono text-xs leading-[170%] text-base-content focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        <code>{verification.command}</code>
      </pre>
    )}
    <div className="mt-3.5 flex flex-wrap items-center gap-2">
      {verification.command !== null && <CopyCommandButton command={verification.command} />}
      {rescan}
    </div>
  </div>
);

/**
 * The first action of an action plan, on the dark panel. The left column says what to change. The
 * right column holds the estimated score and the check of the fix.
 */
export const NextFixCard = ({
  title,
  priority,
  context,
  description,
  code,
  estimate,
  verification,
  rescan,
  className,
  children,
  ...rest
}: NextFixCardProps): ReactElement => (
  <article
    data-next-fix=""
    data-theme="dark"
    className={cx(
      "flex flex-col gap-8 rounded-[20px] bg-ink bg-[radial-gradient(circle_farthest-corner_at_0%_0%_in_oklab,#2dd4a81f_0%,#00000000_36%)] p-5 text-base-content sm:rounded-[28px] sm:p-10 lg:flex-row lg:gap-9",
      className,
    )}
    {...rest}
  >
    <div className="flex min-w-0 flex-1 flex-col">
      <h3 className="max-w-[560px] font-display text-[28px] font-extrabold leading-[106%] tracking-[-0.025em] break-words text-base-content sm:text-[36px] lg:mt-5">
        {title}
      </h3>
      {description.map((text) => (
        <p
          key={text}
          className="mt-3 max-w-[560px] text-[15px] leading-[160%] break-words text-muted"
        >
          {linkify(text)}
        </p>
      ))}
      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        {context !== null && (
          <span className="text-[13px] leading-[18px] break-words text-muted">{context}</span>
        )}
        <span
          className={cx(
            "inline-flex shrink-0 items-center rounded-full px-2.5 py-[5px] font-mono text-[10px] font-semibold uppercase leading-[13px] tracking-[0.08em]",
            priority === "high"
              ? "bg-[#e8614d2e] text-[#f58a7c]"
              : "bg-score-mid-tint text-score-mid-text",
          )}
        >
          {priorityLabel(priority)}
        </span>
      </div>
      {code !== null && (
        <CodeLines
          code={code.text}
          title={code.title}
          data-next-fix-code=""
          className="mt-6 border border-border bg-base-100 px-5 py-4 text-[13px]"
        />
      )}
      {children}
    </div>
    {(estimate !== null || verification !== null) && (
      <div className="flex w-full shrink-0 flex-col gap-4 lg:w-[380px]">
        {estimate !== null && <EstimatePanel estimate={estimate} />}
        {verification !== null && <VerifyPanel verification={verification} rescan={rescan} />}
      </div>
    )}
  </article>
);

export type TopFix = {
  readonly id: string;
  /** The anchor of the fix in the action plan. */
  readonly href: string;
  readonly title: string;
  /** What the scan found. */
  readonly description: string | null;
  /** Where the fix belongs, for example the category label. */
  readonly context: string | null;
  readonly priority: Priority;
  /** The gain as text, for example "est. +17". `null` when the gain is not known. */
  readonly gain: string | null;
};

export type TopFixListProps = Omit<
  HTMLAttributes<HTMLElement>,
  "className" | "children" | "title"
> & {
  /** The heading, for example "Fix these 3 first". */
  readonly title: string;
  readonly fixes: ReadonlyArray<TopFix>;
  /** The total estimate of the listed fixes, for example "est. +17 pts". */
  readonly estimate: string | null;
  /** The link to the full action plan. */
  readonly more: { readonly href: string; readonly label: string };
  readonly className?: string | undefined;
};

const TopFixItem = ({
  fix,
  position,
}: {
  readonly fix: TopFix;
  readonly position: number;
}): ReactElement => (
  <li data-top-fix={fix.id} className="border-b border-border last:border-b-0">
    <a
      href={fix.href}
      className="group/fix flex w-full items-start gap-3 rounded-lg py-5 focus-visible:outline-2 focus-visible:outline-focus-ring sm:gap-[18px]"
    >
      <span
        className="w-8 shrink-0 font-display text-2xl font-extrabold leading-none tracking-[-0.03em] text-base-content/20 sm:w-12 sm:text-[34px]"
        aria-hidden="true"
      >
        {String(position).padStart(2, "0")}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="line-clamp-3 text-lg font-bold leading-[128%] break-words text-base-content group-hover/fix:underline sm:mt-2">
          {fix.title}
        </span>
        {fix.description !== null && (
          <span className="mt-1 line-clamp-3 text-sm leading-[150%] break-words text-muted">
            {fix.description}
          </span>
        )}
        <span className="mt-1 flex flex-wrap items-center gap-2">
          {fix.context !== null && (
            <span className="text-[13px] leading-[18px] text-muted">{fix.context}</span>
          )}
          <span
            className={cx(
              "inline-flex shrink-0 items-center rounded-full px-[7px] py-[3px] font-mono text-[9px] font-semibold uppercase leading-3 tracking-[0.06em]",
              fix.priority === "high"
                ? "bg-score-low-tint text-score-low-text"
                : "bg-score-mid-tint text-score-mid-text",
            )}
          >
            {priorityLabel(fix.priority)}
          </span>
        </span>
      </span>
      {fix.gain !== null && (
        <span
          data-gain=""
          className="shrink-0 rounded-[12px] border border-score-high/65 bg-score-high-tint px-3 py-2 font-display text-[17px] font-extrabold leading-none whitespace-nowrap text-score-high-text"
        >
          {fix.gain}
        </span>
      )}
    </a>
  </li>
);

/**
 * The first fixes of an action plan, each with its gain, as a numbered list of
 * links into the plan. A report shows it next to the score, so the first
 * screen tells the visitor what to fix.
 */
export const TopFixList = ({
  title,
  fixes,
  estimate,
  more,
  className,
  ...rest
}: TopFixListProps): ReactElement => (
  <section
    data-top-fixes=""
    className={cx(
      "flex min-w-0 flex-col rounded-[20px] border border-border bg-base-200 px-5 pt-5 pb-4 sm:rounded-[24px] sm:px-[30px] sm:pt-7 sm:pb-[22px]",
      className,
    )}
    {...rest}
  >
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 pb-1.5">
      <h3 className="font-display text-[28px] font-extrabold leading-none tracking-[-0.03em] text-base-content sm:mt-2.5 sm:text-[34px]">
        {title}
      </h3>
      {estimate !== null && (
        <span className="shrink-0 font-display text-[22px] font-extrabold leading-none text-score-high-text">
          {estimate}
        </span>
      )}
    </div>
    <ol className="flex w-full flex-col">
      {fixes.map((fix, index) => (
        <TopFixItem key={fix.id} fix={fix} position={index + 1} />
      ))}
    </ol>
    <a
      href={more.href}
      className="mt-auto flex w-full items-center gap-1.5 border-t border-border pt-4 text-sm font-semibold leading-[18px] text-base-content hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
    >
      {more.label}
      <span className="ph-arrow-right-bold size-[15px] shrink-0" aria-hidden="true" />
    </a>
  </section>
);
