/**
 * The robots.txt tester. A port of `RobotsTesterLive`: a fetch form and a
 * paste form behind a mode toggle, the form errors, the fetch errors, and a
 * table with one verdict per AI crawler.
 */
import { m, type Locale } from "@isagentready/i18n";
import type { RobotsTest } from "@isagentready/tools/wire";
import { useEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { productPageClass } from "../page-intro.tsx";
import { robotsNotice } from "./copy.ts";
import { displayText, scanDomainOf } from "./display.ts";
import { ModeToolCard, ToolField, type ToolSample } from "./fields.tsx";
import { resultHeadingClass, ToolIntro, ToolScanCta } from "./parts.tsx";
import { useModeTool } from "./use-mode-tool.ts";
import type { RobotsView, ToolView } from "./view.ts";

type Verdict = RobotsTest["verdicts"][number];

/** One row of the verdict table: one blocked crawler, or the allowed crawlers with the same rule. */
type VerdictRow = {
  readonly agents: ReadonlyArray<string>;
  readonly access: Verdict["access"];
  /** The group of the first crawler. */
  readonly group: Verdict["group"];
  /** True when the row groups crawlers that each follow their own group. */
  readonly ownGroups: boolean;
  readonly rule: Verdict["rule"];
};
type VerdictFilter = "all" | "allow" | "disallow";

const pastePlaceholder = "User-agent: GPTBot\nDisallow: /private";

/** The samples of the paste form. The labels are functions, because the locale can change. */
const robotsSamples = (): ReadonlyArray<ToolSample> => [
  {
    id: "search-only",
    label: m.web_allow_search_block_training_6fd7e771(),
    body: [
      "User-agent: *",
      "Allow: /",
      "",
      "User-agent: GPTBot",
      "Disallow: /",
      "",
      "User-agent: ClaudeBot",
      "Disallow: /",
      "",
      "User-agent: Google-Extended",
      "Disallow: /",
    ].join("\n"),
  },
  {
    id: "block-private",
    label: m.web_protect_admin_and_api_3c169f92(),
    body: ["User-agent: *", "Disallow: /admin/", "Disallow: /api/", "Allow: /"].join("\n"),
  },
];

const filterButtonClass = (active: boolean): string =>
  [
    "cursor-pointer rounded-full border px-3.5 py-[7px] text-[13px] leading-4 font-semibold tabular-nums",
    "transition-colors duration-150 pointer-coarse:min-h-11 sm:px-4 sm:py-2 sm:text-sm sm:leading-[18px]",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
    active
      ? "border-transparent bg-ink sm:px-[15px] text-ink-content dark:bg-base-content dark:text-base-100"
      : "border-base-content/15 text-base-content hover:border-base-content/40 max-sm:bg-base-200",
  ].join(" ");

const groupText = (group: string | null): string => {
  if (group === null) {
    return m.default_no_group_60a7e48b();
  }
  return group === "*"
    ? m.default_wildcard_group_fbf56f93()
    : m.default_own_group_agent_e6222ac1({ agent: group });
};

/** The kind of group of a verdict: the group of the crawler itself, the wildcard group or none. */
const groupKind = (verdict: Verdict): string => {
  if (verdict.group === null) {
    return "none";
  }
  return verdict.group === verdict.agent ? "own" : `group:${verdict.group}`;
};

const ruleKey = (rule: Verdict["rule"]): string =>
  rule === null ? "none" : `${rule.directive}:${rule.pattern}`;

/**
 * The rows of the verdict table. Each blocked crawler has its own row, before the allowed
 * crawlers. Allowed crawlers with the same kind of group and the same deciding rule share one
 * row, in the order of their first crawler.
 */
const verdictRows = (verdicts: ReadonlyArray<Verdict>): ReadonlyArray<VerdictRow> => {
  const blocked = verdicts
    .filter((verdict) => verdict.access !== "allow")
    .map((verdict): VerdictRow => ({
      agents: [verdict.agent],
      access: verdict.access,
      group: verdict.group,
      ownGroups: false,
      rule: verdict.rule,
    }));
  const allowed = new Map<string, VerdictRow>();
  for (const verdict of verdicts.filter((candidate) => candidate.access === "allow")) {
    const key = `${groupKind(verdict)}|${ruleKey(verdict.rule)}`;
    const row = allowed.get(key);
    allowed.set(
      key,
      row === undefined
        ? {
            agents: [verdict.agent],
            access: verdict.access,
            group: verdict.group,
            ownGroups: false,
            rule: verdict.rule,
          }
        : {
            ...row,
            agents: [...row.agents, verdict.agent],
            ownGroups: groupKind(verdict) === "own",
          },
    );
  }
  return [...blocked, ...allowed.values()];
};

const ruleText = (rule: Verdict["rule"]): string => {
  if (rule === null) {
    return m.default_no_matching_rule_3d4f86d3();
  }
  return `${rule.directive === "allow" ? "Allow" : "Disallow"}: ${displayText(rule.pattern)}`;
};

const groupLabel = (row: VerdictRow): string =>
  row.ownGroups ? m.web_own_groups_e6bcf4bf() : groupText(row.group);

const sourceText = (result: RobotsTest): string => {
  if (result.target === null) {
    return m.default_rules_from_the_pasted_text_e13e3321();
  }
  return result.found
    ? m.default_rules_from_url_49cded98({ url: `${displayText(result.target.origin)}/robots.txt` })
    : m.default_no_robots_txt_on_domain_the_9bf3c1be({ domain: displayText(result.target.host) });
};

/**
 * True when the focus is still where a submit leaves it: on the page or on a submit button. A
 * visitor who moved to another control during the request keeps the page and the focus.
 */
const focusIsIdle = (active: Element | null): boolean =>
  active === null ||
  active === document.body ||
  (active instanceof HTMLButtonElement && active.type === "submit");

/** The access of a crawler: a badge on a wide screen, and an icon with a word on a phone. */
const AccessLabel = ({ access }: { readonly access: Verdict["access"] }): ReactElement => {
  const allowed = access === "allow";
  return (
    <span
      className={`flex w-fit items-center gap-1 text-[13px] leading-4 font-semibold whitespace-nowrap sm:rounded-full sm:px-2.5 sm:py-1 sm:font-bold ${
        allowed
          ? "text-score-high-text sm:bg-score-high-tint"
          : "text-score-low-text sm:bg-score-low-tint"
      }`}
    >
      <span
        className={`size-3 shrink-0 ${allowed ? "ph-check-bold" : "ph-x-bold"}`}
        aria-hidden="true"
      />
      {allowed ? m.default_allowed_a12a43e5() : m.default_blocked_fb406dbd()}
    </span>
  );
};

/**
 * The names of the crawlers that share a row. On a wide screen the list is as wide as the table
 * (`100cqw`, the width of the table container), below the other cells of its row.
 */
const CrawlerChips = ({ agents }: { readonly agents: ReadonlyArray<string> }): ReactElement => (
  <p className="mt-2.5 flex flex-wrap gap-x-1 gap-y-2 sm:mt-[17px] sm:mb-1 sm:w-[calc(100cqw-2.5rem)] sm:gap-2">
    {agents.map((agent, index) => (
      <span
        key={agent}
        className="rounded-md bg-base-300 px-1.5 py-[3px] font-mono text-[10px] leading-3 text-base-content sm:rounded-lg sm:px-2.5 sm:py-[5px] sm:text-xs sm:leading-4"
      >
        {agent}
        {index < agents.length - 1 && <span className="sr-only">{", "}</span>}
      </span>
    ))}
  </p>
);

/**
 * The classes of a column that only a wide screen shows. On a phone, the crawler cell shows the
 * group and the rule, so the table keeps two columns and does not scroll sideways.
 */
const wideOnly = "hidden sm:table-cell";

const headClass =
  "py-2.5 pr-3 text-left font-mono text-[10px] leading-3 font-normal tracking-[0.08em] text-muted uppercase first:pl-3.5 sm:py-3 sm:font-body sm:text-xs sm:leading-4 sm:font-bold sm:tracking-[0.06em] sm:first:pl-5";

const cellClass = "border-t border-border py-3 pr-3 align-top first:pl-3.5 sm:py-3.5 sm:first:pl-5";

const VerdictTableRow = ({ row }: { readonly row: VerdictRow }): ReactElement => {
  const [first = ""] = row.agents;
  const grouped = row.agents.length > 1;
  return (
    <tr
      id={`robots-verdict-${first}`}
      className={grouped ? "max-sm:bg-score-high-tint" : undefined}
    >
      <td className={cellClass}>
        <p
          className={`text-[13px] leading-4 break-words text-base-content sm:pt-[3px] sm:text-sm sm:leading-[18px] ${
            grouped ? "font-bold" : "font-mono font-semibold sm:font-medium"
          }`}
        >
          {grouped ? m.web_count_crawlers_3e37eea2({ count: row.agents.length }) : first}
        </p>
        <dl className="mt-1 flex flex-col gap-1 sm:hidden">
          <dt className="sr-only">{m.default_group_c4d1c84a()}</dt>
          <dd
            className={`text-xs leading-4 ${grouped ? "font-semibold text-base-content" : "text-muted"}`}
          >
            {groupLabel(row)}
          </dd>
          <dt className="sr-only">{m.default_deciding_rule_d715fa7a()}</dt>
          <dd className="font-mono text-[11px] leading-3.5 break-all text-base-content">
            {ruleText(row.rule)}
          </dd>
        </dl>
        {grouped && <CrawlerChips agents={row.agents} />}
      </td>
      <td className={cellClass}>
        <AccessLabel access={row.access} />
      </td>
      <td className={`${wideOnly} ${cellClass} sm:pt-[17px] sm:text-sm sm:leading-[18px]`}>
        {groupLabel(row)}
      </td>
      <td
        className={`${wideOnly} ${cellClass} font-mono break-all sm:pt-[18px] sm:text-[13px] sm:leading-4`}
      >
        {ruleText(row.rule)}
      </td>
    </tr>
  );
};

const VerdictTable = ({ rows }: { readonly rows: ReadonlyArray<VerdictRow> }): ReactElement => (
  <div className="@container overflow-hidden rounded-2xl border border-border bg-base-200 sm:rounded-[20px]">
    <table className="w-full table-fixed text-base-content">
      <thead className="bg-base-300">
        <tr>
          <th scope="col" className={`${headClass} sm:w-[220px]`}>
            {m.default_crawler_a0f53999()}
          </th>
          <th scope="col" className={`${headClass} w-[98px] sm:w-[120px]`}>
            {m.default_access_94dc3a29()}
          </th>
          <th scope="col" className={`${wideOnly} ${headClass} sm:w-[220px]`}>
            {m.default_group_c4d1c84a()}
          </th>
          <th scope="col" className={`${wideOnly} ${headClass}`}>
            {m.default_deciding_rule_d715fa7a()}
          </th>
        </tr>
      </thead>
      <tbody id="robots-verdicts">
        {rows.map((row) => (
          <VerdictTableRow key={row.agents[0]} row={row} />
        ))}
      </tbody>
    </table>
  </div>
);

const VerdictFilters = ({
  allowed,
  total,
  active,
  onChange,
}: {
  readonly allowed: number;
  readonly total: number;
  readonly active: VerdictFilter;
  readonly onChange: (filter: VerdictFilter) => void;
}): ReactElement => {
  const blocked = total - allowed;
  const options = [
    { id: "all", label: m.web_all_count_24496fd4({ count: total }) },
    { id: "allow", label: m.web_allowed_count_661e1431({ count: allowed }) },
    { id: "disallow", label: m.web_blocked_count_55841459({ count: blocked }) },
  ] as const;
  return (
    <div className="flex flex-col gap-3.5">
      <div
        aria-hidden="true"
        className="flex h-2 w-full overflow-hidden rounded-full bg-base-content/10 sm:hidden"
      >
        <div className="bg-score-high" style={{ width: `${(allowed / total) * 100}%` }} />
        <div className="bg-score-low" style={{ width: `${(blocked / total) * 100}%` }} />
      </div>
      <div
        role="group"
        aria-label={m.web_filter_crawlers_0103f02a()}
        className="flex flex-wrap items-center gap-2"
      >
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            data-verdict-filter={option.id}
            aria-pressed={active === option.id}
            onClick={() => onChange(option.id)}
            className={filterButtonClass(active === option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
};

/** Moves a new result into view when its first row is not fully visible. */
const useReveal = (reveal: boolean): RefObject<HTMLElement | null> => {
  const section = useRef<HTMLElement>(null);
  // A new result appears below the form. When its first row is not fully in view, the page moves
  // the result to the top, so the blocked crawlers are in the first screen.
  // The focus moves to the heading, so it does not stay on a button below the navigation bar.
  useEffect(() => {
    const element = section.current;
    const firstRow = element?.querySelector("#robots-verdicts tr") ?? element;
    if (
      !reveal ||
      !focusIsIdle(document.activeElement) ||
      element === null ||
      firstRow === null ||
      firstRow.getBoundingClientRect().bottom <= window.innerHeight
    ) {
      return;
    }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    element.querySelector<HTMLElement>("#robots-result-heading")?.focus({ preventScroll: true });
  }, [reveal]);
  return section;
};

/** The verdicts of a test. Each value of the site is text. */
export const RobotsResult = ({
  result,
  reveal = false,
}: {
  readonly result: RobotsTest;
  /** True for the answer to the last submit. Only that result may move the page. */
  readonly reveal?: boolean | undefined;
}): ReactElement => {
  const [filter, setFilter] = useState<VerdictFilter>("all");
  const section = useReveal(reveal);
  const total = result.verdicts.length;
  const allowed = result.verdicts.filter((verdict) => verdict.access === "allow").length;
  const rows = verdictRows(
    filter === "all"
      ? result.verdicts
      : result.verdicts.filter((verdict) => verdict.access === filter),
  );
  return (
    <section
      ref={section}
      id="robots-result"
      aria-live="polite"
      className="flex min-w-0 scroll-mt-28 flex-col gap-4 max-sm:pt-2 sm:gap-5"
    >
      <div className="flex flex-col gap-2">
        <h2
          id="robots-result-heading"
          tabIndex={-1}
          className={`${resultHeadingClass} outline-none sm:font-bold`}
        >
          {m.default_allowed_of_total_ai_crawlers_may_814ff45d({
            allowed,
            total,
            path: displayText(result.path),
          })}
        </h2>
        <p
          id="robots-source"
          className="text-sm leading-5 break-words text-base-content/85 sm:leading-[18px] sm:text-muted"
        >
          {sourceText(result)}
        </p>
      </div>
      {total > 0 && (
        <VerdictFilters allowed={allowed} total={total} active={filter} onChange={setFilter} />
      )}
      {rows.length === 0 && total > 0 ? (
        <p className="border-t border-border py-2.5 text-sm leading-5 text-base-content">
          {m.web_no_crawlers_match_this_filter_055e2e64()}
        </p>
      ) : (
        <VerdictTable rows={rows} />
      )}
    </section>
  );
};

const robotsView = (view: ToolView | null): RobotsView | null =>
  view?.kind === "robots" ? view : null;

/** The value of a field after a post of the same mode, else empty. */
const valueOf = (
  input: RobotsView["input"] | undefined,
  action: "fetch" | "paste",
  field: "url" | "path",
): string => (input?.action === action ? input[field] : "");

const PathField = ({
  mode,
  input,
}: {
  readonly mode: "fetch" | "paste";
  readonly input: RobotsView["input"] | undefined;
}): ReactElement => (
  <ToolField
    id={`${mode}_path`}
    name={`${mode}[path]`}
    defaultValue={valueOf(input, mode, "path")}
    label={m.web_path_optional_f9a18deb()}
    placeholder="/blog"
    maxLength={2048}
    mono
    className="sm:flex-1"
  />
);

/**
 * The domain of the scan card. The submitted URL keeps the spelling that the scan API reads. A
 * paste has no domain.
 */
const scanDomain = (
  input: RobotsView["input"] | undefined,
  result: RobotsTest | null,
): string | null =>
  result === null || result.target === null || input === undefined
    ? null
    : scanDomainOf(input.url, result.target.origin);

export const RobotsPage = ({
  locale,
  checkpointCount,
  initial,
}: {
  readonly locale: Locale;
  readonly checkpointCount: number;
  readonly initial: ToolView | null;
}): ReactElement => {
  const tool = useModeTool("robots", locale, initial, robotsView, robotsNotice);
  const { result } = tool;
  const aside = result !== null && result.target === null;
  return (
    <section aria-labelledby="robots-tester-heading" className={productPageClass}>
      <ToolIntro
        locale={locale}
        tool="robots"
        headingId="robots-tester-heading"
        title={m.default_robots_txt_tester_for_ai_crawlers_a90e70ab()}
        intro={m.default_enter_a_domain_or_paste_a_20841e76()}
      />
      <ModeToolCard
        name="robots"
        tool={tool}
        sourceLabel={m.default_robots_txt_source_04c288bd()}
        fetchLabel={m.default_fetch_from_a_site_1c7d1c9b()}
        pasteLabel={m.default_paste_robots_txt_39d2d281()}
        submitLabel={m.default_test_4cd16867()}
        fetchFields={(errorId) => (
          <>
            <ToolField
              id="fetch_url"
              name="fetch[url]"
              defaultValue={valueOf(tool.input, "fetch", "url")}
              label={m.web_domain_24b258a7()}
              placeholder="example.com"
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              required
              errorId={errorId}
              className="sm:flex-2"
            />
            <PathField mode="fetch" input={tool.input} />
          </>
        )}
        pasteField={{
          label: m.default_robots_txt_contents_59d969da(),
          placeholder: pastePlaceholder,
          samples: robotsSamples(),
          attribute: "data-robots-sample",
          className: "max-sm:text-xs max-sm:leading-5",
        }}
        pasteFields={<PathField mode="paste" input={tool.input} />}
      />
      <div
        className={
          aside
            ? "flex flex-col gap-8 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-6"
            : "flex flex-col gap-8 sm:gap-12"
        }
      >
        {result !== null && (
          <RobotsResult
            key={`${result.target?.host ?? "paste"}:${result.path}:${result.verdicts.length}`}
            result={result}
            reveal={tool.fresh}
          />
        )}
        <ToolScanCta
          id="robots-scan-cta"
          locale={locale}
          domain={scanDomain(tool.resultInput, result)}
          tool="robots"
          checkpointCount={checkpointCount}
          placement={aside ? "aside" : "wide"}
        />
      </div>
    </section>
  );
};
