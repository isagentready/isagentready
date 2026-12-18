import { m } from "@isagentready/i18n";
import {
  useEffect,
  useId,
  useRef,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
} from "react";
import { copyToClipboard } from "../hooks/copy-to-clipboard.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";
import { linkify } from "../lib/helpers.tsx";

export type NextFixScore = { readonly label: string; readonly value: number };

/** The progress of the category toward its maximum points, before and after the fix. */
export type NextFixProgress = {
  readonly label: string;
  readonly before: number;
  readonly after: number;
  readonly max: number;
};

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
  /** The estimated time of the fix, for example "About 10 minutes". */
  readonly time?: string | null | undefined;
  /** The file or files that the fix changes, for example "1 file: /robots.txt". */
  readonly file?: string | null | undefined;
  /** The scope of the fix, for example "Affects 3 crawler groups". */
  readonly scope?: string | null | undefined;
  /** A code or diff snippet for the left column. */
  readonly code?: string | null | undefined;
  /** The title of the code or diff snippet. */
  readonly codeTitle?: string | null | undefined;
  /** The category progress that the fix changes, for the estimate panel. */
  readonly progress?: NextFixProgress | null | undefined;
  /** The command that verifies the fix after deploy. */
  readonly verifyCommand?: string | null | undefined;
  /** The note under the verification heading. */
  readonly verifyNote?: string | null | undefined;
  /** The rescan link after the fix. */
  readonly rescanHref?: string | null | undefined;
  readonly rescanLabel?: string | null | undefined;
  readonly className?: string | undefined;
  /** More detail, for example the fix steps. */
  readonly children?: ReactNode;
  /** An action row at the bottom edge of the card, for example the install command of the skills. */
  readonly action?: ReactNode;
};

const present = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined && value !== "";

const gradeOf = (score: number): string => {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 60) return "C";
  if (score >= 40) return "D";
  return "F";
};

/** The score now and after the fix, in the dark estimate panel. */
const EstimatePanel = ({
  before,
  after,
  progress,
  context,
}: {
  readonly before: NextFixScore;
  readonly after: NextFixScore;
  readonly progress: NextFixProgress | null | undefined;
  readonly context: string | null | undefined;
}): ReactElement => {
  const delta = Math.max(after.value - before.value, 0);
  const beforeGrade = gradeOf(before.value);
  const afterGrade = gradeOf(after.value);
  const gradeText =
    beforeGrade === afterGrade ? `Grade ${beforeGrade}` : `Grade ${beforeGrade} → ${afterGrade}`;
  const bar = progress ?? {
    label: present(context) ? context : "Score",
    before: before.value,
    after: after.value,
    max: 100,
  };
  const maximum = Math.max(bar.max, 1);
  const beforeWidth = Math.min(Math.max((bar.before / maximum) * 100, 0), 100);
  const gainWidth = Math.min(
    Math.max(((bar.after - bar.before) / maximum) * 100, 0),
    100 - beforeWidth,
  );
  return (
    <div
      data-score-change=""
      className="flex flex-col rounded-[16px] border border-white/10 bg-white/[0.04] p-5"
    >
      <p className="text-sm font-semibold leading-[18px] text-ink-content">
        Estimate if fixed, not yet measured
      </p>
      <div className="mt-4 flex items-center gap-3.5">
        <span className="flex min-w-0 flex-col">
          <span className="font-mono text-[11px] leading-[14px] font-medium tracking-[0.06em] text-ink-content/65 uppercase">
            {before.label}
          </span>
          <span className="text-score text-[44px] leading-[0.9] tracking-[-0.04em] text-ink-content/65 tabular-nums">
            {before.value}
          </span>
        </span>
        <span className="ph-arrow-right-bold size-6 shrink-0 text-score-high" aria-hidden="true" />
        <span className="flex min-w-0 flex-col">
          <span className="font-mono text-[11px] leading-[14px] font-medium tracking-[0.06em] text-score-high uppercase">
            {after.label}
          </span>
          <span className="text-score text-[44px] leading-[0.9] tracking-[-0.04em] text-score-high tabular-nums">
            {after.value}
          </span>
        </span>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        <span className="inline-flex shrink-0 items-center rounded-full bg-score-high/15 px-2.5 py-1 font-mono text-[11px] leading-[14px] font-bold tracking-[0.06em] text-score-high">
          {`EST. +${delta} PTS`}
        </span>
        <span className="text-sm leading-[18px] font-semibold text-ink-content">{gradeText}</span>
      </div>
      <div className="mt-5 flex flex-col gap-2 border-t border-white/10 pt-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[13px] leading-[18px] text-ink-content/65">{bar.label}</span>
          <span className="font-mono text-[11px] leading-[14px] font-semibold text-ink-content">
            {`${bar.before} → ${bar.after} / ${bar.max}`}
          </span>
        </div>
        <div className="flex h-[6px] w-full shrink-0 overflow-hidden rounded-full bg-white/10">
          <span
            className="h-full rounded-l-full bg-[#8A90F0]"
            style={{ width: `${beforeWidth}%` }}
          />
          {gainWidth > 0 && (
            <span
              className="h-full rounded-r-full bg-score-high"
              style={{ width: `${gainWidth}%` }}
            />
          )}
        </div>
      </div>
    </div>
  );
};

/** The copy button of the verification command, in the dark palette. */
const CopyCommandButton = ({ command }: { readonly command: string }): ReactElement => {
  const ref = useRef<HTMLButtonElement>(null);
  const id = `copy-btn-${useId()}`;
  useEffect(() => mountOn(ref, copyToClipboard), []);
  return (
    <button
      ref={ref}
      id={id}
      type="button"
      data-copy-text={command}
      className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-white/20 px-3.5 py-2 text-[13px] leading-[17px] font-semibold text-ink-content transition-colors hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-focus-ring"
    >
      <span className="ph-copy size-3.5 shrink-0" data-copy-icon="" aria-hidden="true" />
      <span
        className="ph-check hidden size-3.5 shrink-0 text-score-high"
        data-check-icon=""
        aria-hidden="true"
      />
      {m.default_copy_command_191b6e3f()}
    </button>
  );
};

/** The panel that verifies the fix after deploy. */
const VerifyPanel = ({
  command,
  note,
  rescanHref,
  rescanLabel,
}: {
  readonly command: string | null | undefined;
  readonly note: string | null | undefined;
  readonly rescanHref: string | null | undefined;
  readonly rescanLabel: string | null | undefined;
}): ReactElement => (
  <div
    data-verify-panel=""
    className="flex flex-col rounded-[16px] border border-white/10 bg-white/[0.04] p-5"
  >
    <div className="flex items-center gap-2">
      <span
        className="ph-terminal-window-bold size-4 shrink-0 text-score-high"
        aria-hidden="true"
      />
      <p className="text-[15px] leading-[18px] font-bold text-ink-content">
        {m.web_verify_the_fix_60d98116()}
      </p>
    </div>
    {present(note) && (
      <p className="mt-1.5 text-[13px] leading-[150%] text-ink-content/65">{note}</p>
    )}
    {present(command) && (
      <div className="mt-3 flex flex-col rounded-[14px] border border-white/10 bg-[#0F1116] px-4 py-3">
        <span className="font-mono text-xs leading-[1.6] break-words whitespace-pre-wrap text-ink-content">
          <span className="text-ink-content/55">$ </span>
          {command}
        </span>
      </div>
    )}
    <div className="mt-3.5 flex flex-wrap items-center gap-2">
      {present(command) && <CopyCommandButton command={command} />}
      {present(rescanHref) && (
        <a
          href={rescanHref}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-score-high px-3.5 py-2 text-[13px] leading-[17px] font-semibold text-ink hover:brightness-105 focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <span className="ph-arrow-clockwise-bold size-3.5 shrink-0" aria-hidden="true" />
          {present(rescanLabel) ? rescanLabel : m.default_rescan_d0e12027()}
        </a>
      )}
    </div>
  </div>
);

/** The metadata row: time, file and scope, when provided. */
const MetaRow = ({
  time,
  file,
  scope,
}: {
  readonly time: string | null | undefined;
  readonly file: string | null | undefined;
  readonly scope: string | null | undefined;
}): ReactElement | null =>
  present(time) || present(file) || present(scope) ? (
    <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2" data-next-fix-meta="">
      {present(time) && (
        <span className="inline-flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-ink-content/80">
          <span className="ph-clock-bold size-4 shrink-0 text-ink-content/55" aria-hidden="true" />
          {time}
        </span>
      )}
      {present(file) && (
        <span className="inline-flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-ink-content/80">
          <span
            className="ph-file-text-bold size-4 shrink-0 text-ink-content/55"
            aria-hidden="true"
          />
          {file}
        </span>
      )}
      {present(scope) && (
        <span className="inline-flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-ink-content/80">
          <span className="ph-eye-bold size-4 shrink-0 text-ink-content/55" aria-hidden="true" />
          {scope}
        </span>
      )}
    </div>
  ) : null;

const codeLineClass = (line: string): string => {
  if (line.startsWith("+")) return "text-[#5EE0B4]";
  if (line.startsWith("-")) return "text-[#F58A7C]";
  if (line.trimStart().startsWith("#")) return "text-[#8A909C]";
  return "text-ink-content";
};

/** The dark code or diff box of the left column. */
const CodeBox = ({
  code,
  title,
}: {
  readonly code: string;
  readonly title: string | null | undefined;
}): ReactElement => (
  <div
    data-next-fix-code=""
    className="mt-5 overflow-x-auto rounded-[14px] border border-white/10 bg-[#0F1116] px-5 py-4 font-mono text-[13px] leading-[1.65]"
  >
    {present(title) && <p className="whitespace-pre text-[#8A909C]">{`# ${title}`}</p>}
    {code.split("\n").map((line, index) => (
      <p key={index} className={cx("whitespace-pre", codeLineClass(line))}>
        {line === "" ? " " : line}
      </p>
    ))}
  </div>
);

/** The evidence and the recommendation, when the issue has them. */
const Summary = ({
  evidence,
  recommendation,
}: {
  readonly evidence: string | null | undefined;
  readonly recommendation: string | null | undefined;
}): ReactElement | null =>
  present(evidence) || present(recommendation) ? (
    <div className="mt-3 space-y-2">
      {present(evidence) && (
        <p className="text-[15px] leading-[1.5] break-words text-ink-content/75">
          {linkify(evidence)}
        </p>
      )}
      {present(recommendation) && (
        <p className="text-[15px] leading-[1.5] break-words text-ink-content/90">
          {linkify(recommendation)}
        </p>
      )}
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
 * The first action of an action plan in the dark Paper card. The left column
 * holds the title, the description and the code; the right column holds the
 * estimate and the verification of the fix.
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
  time,
  file,
  scope,
  code,
  codeTitle,
  progress,
  verifyCommand,
  verifyNote,
  rescanHref,
  rescanLabel,
  className,
  children,
  action,
  ...rest
}: NextFixCardProps): ReactElement => {
  const hasEstimate =
    before !== null && before !== undefined && after !== null && after !== undefined;
  const hasVerify = present(verifyCommand) || present(rescanHref);
  return (
    <article
      data-next-fix=""
      data-paper-section="a4HU"
      data-theme="dark"
      className={cx("overflow-hidden rounded-[20px] bg-ink p-7 text-ink-content sm:p-9", className)}
      {...rest}
    >
      <div
        className={cx(
          "grid gap-7",
          (hasEstimate || hasVerify) && "lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]",
        )}
      >
        <div className="min-w-0">
          <span className="inline-block font-mono text-[11px] leading-[14px] font-semibold tracking-[0.08em] text-score-high uppercase">
            {eyebrow}
          </span>
          <h3 className="mt-3 max-w-2xl font-display text-2xl leading-[1.06] font-extrabold tracking-[-0.025em] text-ink-content sm:text-[28px]">
            {title}
          </h3>
          <Summary evidence={evidence} recommendation={recommendation} />
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            {present(context) && (
              <span className="text-[13px] leading-[18px] text-ink-content/70">{context}</span>
            )}
            <span
              className={cx(
                "inline-flex shrink-0 items-center rounded-full px-2.5 py-[5px] font-mono text-[10px] leading-[13px] font-semibold tracking-[0.06em] uppercase",
                priority === "high"
                  ? "bg-[#E8614D2E] text-[#F58A7C]"
                  : "bg-[#FDCD502E] text-[#FDCD50]",
              )}
            >
              {priorityLabel}
            </span>
          </div>
          <MetaRow time={time} file={file} scope={scope} />
          {present(code) && <CodeBox code={code} title={codeTitle} />}
        </div>
        {(hasEstimate || hasVerify) && (
          <div className="flex min-w-0 flex-col gap-4">
            {before !== null && before !== undefined && after !== null && after !== undefined && (
              <EstimatePanel before={before} after={after} progress={progress} context={context} />
            )}
            {hasVerify && (
              <VerifyPanel
                command={verifyCommand}
                note={verifyNote}
                rescanHref={rescanHref}
                rescanLabel={rescanLabel}
              />
            )}
          </div>
        )}
      </div>
      {children !== null && children !== undefined && (
        <div className="mt-6 min-w-0" data-next-fix-details="">
          {children}
        </div>
      )}
      <ActionRow action={action} />
    </article>
  );
};

export type TopFix = {
  readonly id: string;
  /** The anchor of the fix in the action plan. */
  readonly href: string;
  readonly title: string;
  /** A concise description of the fix, for example the evidence of the issue. */
  readonly description?: string | null | undefined;
  /** Where the fix belongs, for example the category label. */
  readonly context?: string | null | undefined;
  /** The priority of the fix, for the tinted priority chip. */
  readonly priority?: "high" | "medium" | null | undefined;
  /** The gain as text, for example "+17 pts". `null` when the gain is not known. */
  readonly gain: string | null;
};

export type TopFixListProps = Omit<HTMLAttributes<HTMLElement>, "className" | "children"> & {
  /** The label above the list, for example "Fix these first". */
  readonly eyebrow: string;
  readonly fixes: ReadonlyArray<TopFix>;
  /** The total estimate of the listed fixes, for example "est. +17 pts". */
  readonly estimate?: string | null | undefined;
  /** The link to the full action plan. Without it, the list shows no link. */
  readonly more?: { readonly href: string; readonly label: string } | null | undefined;
  readonly className?: string | undefined;
};

const sumGains = (fixes: ReadonlyArray<TopFix>): number =>
  fixes.reduce((sum, fix) => {
    if (fix.gain === null) return sum;
    const match = /\d+/.exec(fix.gain);
    return match === null ? sum : sum + Number(match[0]);
  }, 0);

const fallbackEstimate = (fixes: ReadonlyArray<TopFix>): string | null => {
  const total = sumGains(fixes);
  return total > 0 ? `est. +${total} pts` : null;
};

/**
 * The first fixes of an action plan, each with its gain, as a numbered list of
 * links into the plan. A report shows it next to the score, so the first
 * screen tells the visitor what to fix.
 */
export const TopFixList = ({
  eyebrow,
  fixes,
  estimate,
  more,
  className,
  ...rest
}: TopFixListProps): ReactElement => {
  const total = estimate ?? fallbackEstimate(fixes);
  return (
    <section
      data-top-fixes=""
      className={cx("flex flex-col rounded-[20px] border border-border bg-base-200 p-7", className)}
      {...rest}
    >
      <div className="flex items-end justify-between gap-4">
        <h3 className="text-score text-[28px] leading-none tracking-[-0.025em] text-base-content sm:text-[34px]">
          {eyebrow}
        </h3>
        {total !== null && total !== "" && (
          <span className="text-score shrink-0 text-[22px] leading-none text-score-high-text">
            {total}
          </span>
        )}
      </div>
      <ol className="mt-2 flex w-full flex-col">
        {fixes.map((fix, index) => {
          const fixPriority = fix.priority ?? (fix.gain !== null ? "high" : "medium");
          return (
            <li
              key={fix.id}
              data-top-fix={fix.id}
              className="border-b border-border py-5 last:border-b-0"
            >
              <a
                href={fix.href}
                className="group/fix flex min-h-11 items-start gap-4 rounded-lg focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                <span
                  className="text-score w-8 shrink-0 text-[34px] leading-none tracking-[-0.025em] text-base-content/20 sm:w-10"
                  aria-hidden="true"
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-3 block text-lg leading-[1.28] font-bold break-words text-base-content group-hover/fix:underline">
                    {fix.title}
                  </span>
                  {present(fix.description) && (
                    <span className="mt-1 block text-sm leading-[1.5] text-muted">
                      {fix.description}
                    </span>
                  )}
                  <span className="mt-2 flex flex-wrap items-center gap-2">
                    {present(fix.context) && (
                      <span className="text-[13px] leading-[18px] text-muted">{fix.context}</span>
                    )}
                    <span
                      className={cx(
                        "inline-flex shrink-0 items-center rounded-full px-1.5 py-[3px] font-mono text-[9px] leading-[12px] font-semibold tracking-[0.06em]",
                        fixPriority === "high"
                          ? "bg-score-low-tint text-score-low-text"
                          : "bg-score-mid-tint text-score-mid-text",
                      )}
                    >
                      {fixPriority === "high" ? "HIGH PRIORITY" : "MEDIUM PRIORITY"}
                    </span>
                  </span>
                </span>
                {fix.gain !== null && (
                  <span
                    data-gain=""
                    className="text-score shrink-0 rounded-[12px] border border-score-high/65 bg-score-high-tint px-3 py-2 text-[17px] leading-none whitespace-nowrap text-score-high-text"
                  >
                    {`est. ${fix.gain}`}
                  </span>
                )}
              </a>
            </li>
          );
        })}
      </ol>
      {more !== null && more !== undefined && (
        <a
          href={more.href}
          className="mt-auto inline-flex min-h-11 w-full items-center gap-1.5 border-t border-border pt-4 text-sm leading-[18px] font-semibold text-base-content hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          {more.label}
          <span className="ph-arrow-right-bold size-4 shrink-0" aria-hidden="true" />
        </a>
      )}
    </section>
  );
};
