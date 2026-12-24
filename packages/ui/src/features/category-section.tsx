import { m } from "@isagentready/i18n";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { progressiveDisclosure, type MaterializeRequest } from "../hooks/progressive-disclosure.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";
import { categoryBarBg, scoreColor, type ScoreBands } from "../lib/helpers.tsx";

type Category = "discovery" | "search" | "semantics" | "protocols" | "security" | "training";

/** The points of a category in the headline score. */
export type CategoryPoints = { readonly earned: number; readonly max: number };

/** Content that loads the first time the section opens. */
export type LazyCategory = {
  readonly event: string;
  readonly payload?: Readonly<Record<string, string | number | boolean | null>> | undefined;
  /** Checkpoint summaries for a browser without JavaScript. */
  readonly fallbackItems: ReadonlyArray<{ readonly name: string; readonly status: string }>;
  readonly onRequest: MaterializeRequest;
};

/** The category score from 0 to 100 with the color limits of its methodology version, or no score. */
type CategoryScore =
  | { readonly score: number | null; readonly bands: ScoreBands }
  | { readonly score?: undefined; readonly bands?: undefined };

/** What the summary row of a category shows. */
type CategoryHeading = CategoryScore & {
  readonly label: string;
  readonly category: Category;
  /** The points in the headline score. They win over the score. */
  readonly points?: CategoryPoints | null | undefined;
  readonly weight?: number | null | undefined;
  readonly subtitle?: string | null | undefined;
  /** The status text in place of a missing score. */
  readonly state?: string | null | undefined;
  readonly failureSummary?: string | null | undefined;
  /** The number of the category in the report, for example `1` for `01`. */
  readonly index?: number | undefined;
  /** The step of the agent, for example "Find". */
  readonly step?: string | undefined;
};

export type CategorySectionProps = CategoryHeading & {
  readonly id?: string | undefined;
  readonly open?: boolean | undefined;
  readonly lazy?: LazyCategory | undefined;
  /** The data attributes of the disclosure, for example the state of the category. */
  readonly attributes?: Readonly<Record<`data-${string}`, string>> | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
};

const badgeColors: Readonly<Record<Category, string>> = {
  discovery: "bg-cat-discovery",
  search: "bg-cat-search",
  semantics: "bg-cat-semantics",
  protocols: "bg-cat-protocols",
  security: "bg-cat-security",
  training: "bg-cat-training",
};

/** The number, the maximum and the bar of a category: its points, else its score. */
const Figure = ({
  category,
  value,
  max,
  tone,
}: {
  readonly category: Category;
  readonly value: number;
  readonly max: number;
  readonly tone: string | null;
}): ReactElement => (
  <span className="flex shrink-0 flex-col items-end gap-2">
    <span className="flex items-baseline sm:gap-1">
      <span
        className={cx(
          "font-display text-[20px] font-extrabold leading-6 sm:text-[28px] sm:leading-none sm:tracking-[-0.02em]",
          tone ?? "text-base-content",
        )}
      >
        {value}
      </span>
      <span className="font-mono text-[11px] font-medium leading-[14px] text-muted sm:text-xs">
        /<span className="max-sm:hidden"> </span>
        {max}
      </span>
    </span>
    <span
      className="hidden h-[5px] w-[92px] shrink-0 overflow-hidden rounded-full bg-base-300 sm:flex lg:w-[140px]"
      aria-hidden="true"
    >
      <span
        className={cx("h-full rounded-full", categoryBarBg(category))}
        style={{ width: `${max === 0 ? 0 : (value / max) * 100}%` }}
      />
    </span>
  </span>
);

/** The figure of a scored category, or the status text of a category without a score. */
const FigureOrState = ({
  category,
  points,
  score,
  bands,
  state,
}: CategoryHeading): ReactElement | null => {
  if (points !== null && points !== undefined) {
    return <Figure category={category} value={points.earned} max={points.max} tone={null} />;
  }
  if (score !== null && score !== undefined) {
    return <Figure category={category} value={score} max={100} tone={scoreColor(score, bands)} />;
  }
  return state === null || state === undefined ? null : (
    <span className="max-w-[180px] shrink-0 text-right max-sm:sr-only text-[13px] font-semibold leading-4 text-muted">
      {state}
    </span>
  );
};

const metaText = ({
  weight,
  failureSummary,
  subtitle,
}: Pick<CategoryHeading, "weight" | "failureSummary" | "subtitle">): string =>
  [
    weight === null || weight === undefined ? null : m.default_weight_weight_1c0ec0df({ weight }),
    failureSummary,
    subtitle,
  ]
    .filter((item) => item !== null && item !== undefined)
    .join(", ");

/** The summary row: the number, the label with the step, the meta line and the figure. */
const CategorySummary = ({
  sectionId,
  heading,
}: {
  readonly sectionId: string;
  readonly heading: CategoryHeading;
}): ReactElement => {
  const { category, label, index, step } = heading;
  const meta = metaText(heading);
  return (
    <summary
      aria-controls={`${sectionId}-details`}
      className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[16px] p-4 hover:bg-base-content/[0.02] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring sm:gap-[18px] sm:rounded-[20px] sm:px-[26px] sm:py-[22px] sm:[[open]>&]:pb-[18px]"
    >
      {index !== undefined && (
        <span
          className={cx(
            "flex size-8 shrink-0 items-center justify-center rounded-[9px] font-mono text-xs font-bold leading-4 text-primary-content sm:size-10 sm:rounded-[12px] sm:font-display sm:text-base sm:font-extrabold sm:leading-5",
            badgeColors[category],
          )}
          aria-hidden="true"
        >
          {String(index).padStart(2, "0")}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:gap-1">
        <span className="flex flex-wrap items-center gap-2.5">
          <span className="text-base font-bold leading-5 break-words text-base-content sm:text-[20px] sm:leading-6">
            {label}
          </span>
          {step !== undefined && (
            <span className="shrink-0 rounded-full bg-base-300 px-2 py-[3px] font-mono text-[10px] font-medium uppercase leading-[13px] tracking-[0.08em] text-base-content max-sm:hidden">
              {step}
            </span>
          )}
        </span>
        {meta !== "" && (
          <span className="text-xs leading-4 text-muted sm:text-[13px] sm:leading-[18px]">
            {meta}
          </span>
        )}
      </span>
      <FigureOrState {...heading} />
      <span className="flex size-[18px] shrink-0 items-center justify-center text-base-content sm:size-9 sm:rounded-full sm:border sm:border-border">
        <span
          className="result-disclosure-caret ph-caret-down-bold size-4 transition-transform duration-200"
          aria-hidden="true"
        />
      </span>
    </summary>
  );
};

/** The placeholder of content that loads the first time the section opens. */
const LazyDetails = ({
  fallbackItems,
}: {
  readonly fallbackItems: LazyCategory["fallbackItems"];
}): ReactElement => (
  <>
    <div
      data-category-loading=""
      role="status"
      aria-live="polite"
      hidden
      className="py-3 text-sm text-muted"
    >
      {m.default_loading_5ad37485()}
    </div>
    <noscript>
      <ul className="ml-5 list-disc space-y-1 py-3 text-sm text-base-content">
        {fallbackItems.map((item) => (
          <li key={item.name}>
            {item.name}: {item.status}
          </li>
        ))}
      </ul>
    </noscript>
  </>
);

/** Asks for the content the first time a lazy section opens. */
const useLazyContent = (
  ref: RefObject<HTMLDetailsElement | null>,
  lazy: LazyCategory | undefined,
): void => {
  const request = useEffectEvent((event: string, payload: unknown): void =>
    lazy?.onRequest(event, payload),
  );
  const event = lazy?.event;
  useEffect(
    () =>
      event === undefined
        ? undefined
        : mountOn(
            ref,
            progressiveDisclosure((name, payload) => request(name, payload)),
          ),
    [ref, event],
  );
};

/** A category disclosure with its figure and its checkpoint rows. */
export const CategorySection = ({
  id,
  open,
  lazy,
  attributes,
  className,
  children,
  ...heading
}: CategorySectionProps): ReactElement => {
  const generatedId = `cat-${heading.category}-${useId()}`;
  const sectionId = id ?? generatedId;
  const ref = useRef<HTMLDetailsElement>(null);
  useLazyContent(ref, lazy);
  return (
    <details
      ref={ref}
      id={sectionId}
      open={open}
      data-category-disclosure=""
      data-event={lazy?.event}
      data-payload={lazy === undefined ? undefined : JSON.stringify(lazy.payload ?? {})}
      className={cx(
        "result-disclosure rounded-[16px] border border-border bg-base-200 sm:rounded-[20px]",
        className,
      )}
      {...attributes}
    >
      <CategorySummary sectionId={sectionId} heading={heading} />
      <div
        id={`${sectionId}-details`}
        data-category-details=""
        className="px-4 pb-2.5 sm:px-[26px]"
      >
        <div className="border-t border-border">
          {lazy === undefined ? children : <LazyDetails fallbackItems={lazy.fallbackItems} />}
        </div>
      </div>
    </details>
  );
};
