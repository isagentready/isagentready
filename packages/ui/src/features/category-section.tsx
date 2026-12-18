import { m } from "@isagentready/i18n";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { inView } from "../hooks/in-view.ts";
import { progressiveDisclosure, type MaterializeRequest } from "../hooks/progressive-disclosure.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";
import { categoryBarBg, scoreColor, type ScoreBand } from "../lib/helpers.tsx";

type Category = "discovery" | "search" | "semantics" | "protocols" | "security" | "training";
type CategoryStep = "FIND" | "READ" | "ACT";

export type CategorySectionProps = Omit<
  HTMLAttributes<HTMLDetailsElement>,
  "className" | "children"
> & {
  readonly id?: string | undefined;
  readonly label: string;
  readonly category: Category;
  /**
   * The icon (default: the icon of the category) and the color band of the
   * score (default: the band of the current scale).
   */
  readonly appearance?: { readonly icon?: string; readonly band?: ScoreBand } | undefined;
  /** The category score. Null for a category without a score. */
  readonly score?: number | null | undefined;
  readonly weight?: number | null | undefined;
  readonly subtitle?: string | null | undefined;
  /** The status text in place of a missing score. */
  readonly state?: string | null | undefined;
  readonly failureSummary?: string | null | undefined;
  /** The number of the category in the report, for example `1` for `01`. */
  readonly index?: number | undefined;
  /** The agent journey step of the category, for example `FIND`. */
  readonly step?: CategoryStep | undefined;
  readonly open?: boolean | undefined;
  /** False when the content is not in this render yet. */
  readonly materialized?: boolean | undefined;
  /** The request that loads the content the first time the section opens. */
  readonly materializeEvent?: string | null | undefined;
  readonly materializePayload?:
    | Readonly<Record<string, string | number | boolean | null>>
    | undefined;
  /** Checkpoint summaries for a browser without JavaScript. */
  readonly fallbackItems?:
    | ReadonlyArray<{ readonly name: string; readonly status: string }>
    | undefined;
  /** Called with the materialize event and payload. */
  readonly onMaterialize?: MaterializeRequest | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
};

const badgeColors: Readonly<Record<Category, string>> = {
  discovery: "bg-cat-discovery text-primary-content",
  search: "bg-cat-search text-primary-content",
  semantics: "bg-cat-semantics text-primary-content",
  protocols: "bg-cat-protocols text-primary-content",
  security: "bg-cat-security text-primary-content",
  training: "bg-cat-training text-primary-content",
};

const defaultNumbers: Readonly<Record<Category, string>> = {
  discovery: "01",
  search: "03",
  semantics: "02",
  protocols: "04",
  security: "03",
  training: "04",
};

const defaultSteps: Readonly<Record<Category, CategoryStep>> = {
  discovery: "FIND",
  search: "ACT",
  semantics: "READ",
  protocols: "ACT",
  security: "ACT",
  training: "ACT",
};

const stepLabel = (category: Category, step: CategoryStep | undefined): CategoryStep =>
  step ?? defaultSteps[category];

const scoreBarId = (sectionId: string, score: number): string => `${sectionId}-bar-${score}`;

const ScoreBar = ({
  sectionId,
  score,
  band,
  category,
}: {
  readonly sectionId: string;
  readonly score: number;
  readonly band: ScoreBand | undefined;
  readonly category: Category;
}): ReactElement => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => mountOn(ref, inView), [score]);
  return (
    <div className="flex shrink-0 flex-col items-end gap-2">
      <span className="flex items-baseline gap-1.5">
        <span
          className={cx(
            "font-display text-[28px] font-extrabold leading-none tracking-tight tabular-nums",
            scoreColor(score, band) ?? "text-base-content",
          )}
        >
          {score}
        </span>
        <span className="font-mono text-xs font-medium leading-[14px] text-muted">/100</span>
      </span>
      <div
        id={scoreBarId(sectionId, score)}
        className="hidden h-[5px] w-[92px] shrink-0 overflow-hidden rounded-full bg-base-300 sm:block lg:w-[140px]"
        aria-hidden="true"
      >
        <div
          ref={ref}
          id={`${sectionId}-bar`}
          data-animate=""
          className={cx("block h-full rounded-full animate-bar-fill", categoryBarBg(category))}
          style={{ width: `${score}%` }}
        />
      </div>
    </div>
  );
};

const meta = (
  weight: number | null | undefined,
  failureSummary: string | null | undefined,
  subtitle: string | null | undefined,
): ReadonlyArray<string> =>
  [
    weight === null || weight === undefined ? null : m.default_weight_weight_1c0ec0df({ weight }),
    failureSummary,
    subtitle,
  ].filter((item) => item !== null && item !== undefined);

/** The score bar of a scored category, or the status text of a category without a score. */
const ScoreOrState = ({
  sectionId,
  category,
  score,
  band,
  state,
}: {
  readonly sectionId: string;
  readonly category: Category;
  readonly score: number | null;
  readonly band: ScoreBand | undefined;
  readonly state: string | null | undefined;
}): ReactElement | null => {
  if (score !== null) {
    return <ScoreBar sectionId={sectionId} score={score} band={band} category={category} />;
  }
  return state === null || state === undefined ? null : (
    <span className="max-w-[180px] shrink-0 text-right text-xs font-semibold text-muted">
      {state}
    </span>
  );
};

/** The placeholder of content that loads the first time the section opens. */
const LazyDetails = ({
  sectionId,
  fallbackItems,
}: {
  readonly sectionId: string;
  readonly fallbackItems: ReadonlyArray<{ readonly name: string; readonly status: string }>;
}): ReactElement => (
  <div id={`${sectionId}-details`}>
    <div
      data-category-loading=""
      role="status"
      aria-live="polite"
      hidden
      className="border-t border-border px-4 py-3 text-sm text-muted"
    >
      {m.default_loading_5ad37485()}
    </div>
    <noscript>
      <ul className="ml-9 list-disc space-y-1 border-t border-border px-4 py-3 text-sm text-base-content/80">
        {fallbackItems.map((item) => (
          <li key={item.name}>
            {item.name}: {item.status}
          </li>
        ))}
      </ul>
    </noscript>
  </div>
);

/** Asks for the content the first time a lazy section opens. */
const useMaterialize = (
  ref: RefObject<HTMLDetailsElement | null>,
  lazy: boolean,
  materializeEvent: string | null,
  onMaterialize: MaterializeRequest | undefined,
): void => {
  const materialize = useEffectEvent((event: string, payload: unknown): void =>
    onMaterialize?.(event, payload),
  );
  useEffect(
    () =>
      lazy
        ? mountOn(
            ref,
            progressiveDisclosure((event, payload) => materialize(event, payload)),
          )
        : undefined,
    [ref, lazy, materializeEvent],
  );
};

/** The summary row of a category section: the number, the label, the meta line and the score. */
const CategorySummary = ({
  sectionId,
  category,
  appearance,
  label,
  metaItems,
  score,
  state,
  index,
  step,
}: {
  readonly sectionId: string;
  readonly category: Category;
  readonly appearance: { readonly band?: ScoreBand } | undefined;
  readonly label: string;
  readonly metaItems: ReadonlyArray<string>;
  readonly score: number | null;
  readonly state: string | null | undefined;
  readonly index: number | undefined;
  readonly step: CategoryStep | undefined;
}): ReactElement => {
  const number = index === undefined ? defaultNumbers[category] : String(index).padStart(2, "0");
  const chip = stepLabel(category, step);
  return (
    <summary
      aria-controls={`${sectionId}-details`}
      className="group/cat flex min-h-11 cursor-pointer flex-wrap items-center gap-4 px-5 py-5 hover:bg-base-content/[0.03] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
    >
      <span
        className={cx(
          "flex size-10 shrink-0 items-center justify-center rounded-[12px] font-display text-base font-extrabold leading-5",
          badgeColors[category],
        )}
        aria-hidden="true"
      >
        {number}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1 text-left">
        <span className="flex flex-wrap items-center gap-2.5">
          <span className="text-[20px] font-bold leading-[130%] text-base-content">{label}</span>
          <span className="inline-flex shrink-0 items-center rounded-full bg-base-300 px-2.5 py-[3px] font-mono text-[10px] font-medium leading-[13px] tracking-[0.06em] text-base-content">
            {chip}
          </span>
        </span>
        {metaItems.length > 0 && (
          <span className="block text-[13px] leading-[18px] text-muted">
            {metaItems.join(" · ")}
          </span>
        )}
      </span>
      <ScoreOrState
        sectionId={sectionId}
        category={category}
        score={score}
        band={appearance?.band}
        state={state}
      />
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-base-content">
        <span
          className="result-disclosure-caret ph-caret-down size-4 transition-transform duration-200"
          aria-hidden="true"
        />
      </span>
    </summary>
  );
};

/** The content of a materialized section. */
const Details = ({
  sectionId,
  children,
}: {
  readonly sectionId: string;
  readonly children: ReactNode;
}): ReactElement => (
  <div id={`${sectionId}-details`} data-category-details="" className="border-t border-border">
    {children}
  </div>
);

/**
 * The id and the element ref of a section. The id is the `id` prop, or a generated id with the
 * category. A section without its content asks for the content the first time it opens.
 */
const useCategorySection = ({
  id,
  category,
  materialized,
  materializeEvent,
  onMaterialize,
}: {
  readonly id: string | undefined;
  readonly category: Category;
  readonly materialized: boolean;
  readonly materializeEvent: string | null;
  readonly onMaterialize: MaterializeRequest | undefined;
}): { readonly ref: RefObject<HTMLDetailsElement | null>; readonly sectionId: string } => {
  const generatedId = `cat-${category}-${useId()}`;
  const ref = useRef<HTMLDetailsElement>(null);
  useMaterialize(ref, !materialized && materializeEvent !== null, materializeEvent, onMaterialize);
  return { ref, sectionId: id ?? generatedId };
};

/** A category disclosure with the score, the weight and the checkpoint rows. */
export const CategorySection = ({
  id,
  label,
  category,
  appearance,
  score = null,
  weight,
  subtitle,
  state,
  failureSummary,
  index,
  step,
  open = false,
  materialized = true,
  materializeEvent = null,
  materializePayload = {},
  fallbackItems = [],
  onMaterialize,
  className,
  children,
  ...rest
}: CategorySectionProps): ReactElement => {
  const { ref, sectionId } = useCategorySection({
    id,
    category,
    materialized,
    materializeEvent,
    onMaterialize,
  });
  return (
    <details
      ref={ref}
      id={sectionId}
      open={open}
      data-category-disclosure=""
      data-m={String(materialized)}
      // React renders no attribute for null.
      data-event={materializeEvent}
      data-payload={JSON.stringify(materializePayload)}
      className={cx(
        "result-disclosure overflow-hidden rounded-[20px] border border-border bg-base-200",
        className,
      )}
      {...rest}
    >
      <CategorySummary
        sectionId={sectionId}
        category={category}
        appearance={appearance}
        label={label}
        metaItems={meta(weight, failureSummary, subtitle)}
        score={score}
        state={state}
        index={index}
        step={step}
      />
      {materialized ? (
        <Details sectionId={sectionId}>{children}</Details>
      ) : (
        <LazyDetails sectionId={sectionId} fallbackItems={fallbackItems} />
      )}
    </details>
  );
};
