/**
 * The robots.txt tester. A port of `RobotsTesterLive`: a fetch form and a
 * paste form behind a mode toggle, the form errors, the fetch errors, and a
 * table with one verdict per AI crawler.
 */
import { m, type Locale } from "@isagentready/i18n";
import { Badge } from "@isagentready/ui/atoms/badge";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { InlineCode } from "@isagentready/ui/atoms/prose";
import { Tabs } from "@isagentready/ui/atoms/tabs";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import { Table } from "@isagentready/ui/core/table";
import { FormInput } from "@isagentready/ui/forms/form-input";
import { FormTextarea } from "@isagentready/ui/forms/form-textarea";
import { UrlInput } from "@isagentready/ui/forms/url-input";
import type { RobotsTest } from "@isagentready/tools/wire";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { robotsNotice } from "./copy.ts";
import { displayText, scanDomainOf } from "./display.ts";
import {
  ToolFailureCallout,
  ToolFormError,
  ToolIntro,
  ToolSampleBar,
  ToolScanCta,
} from "./parts.tsx";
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

const robotsCopy = {
  en: {
    filterLabel: "Filter crawlers",
    all: "All",
    allowed: "Allowed",
    blocked: "Blocked",
    noMatchingFilter: "No crawlers match this filter.",
    crawlers: (count: number): string => `${count} crawlers`,
    ownGroups: "Own group of each crawler",
    sampleHeading: "Try a sample:",
    samples: [
      {
        id: "search-only",
        label: "Allow search, block training",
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
        label: "Protect /admin and /api",
        body: ["User-agent: *", "Disallow: /admin/", "Disallow: /api/", "Allow: /"].join("\n"),
      },
    ],
  },
  nl: {
    filterLabel: "Filter crawlers",
    all: "Alle",
    allowed: "Toegestaan",
    blocked: "Geblokkeerd",
    noMatchingFilter: "Geen crawlers voor dit filter.",
    crawlers: (count: number): string => `${count} crawlers`,
    ownGroups: "Eigen groep per crawler",
    sampleHeading: "Probeer een voorbeeld:",
    samples: [
      {
        id: "search-only",
        label: "Zoeken toestaan, training blokkeren",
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
        label: "/admin en /api afschermen",
        body: ["User-agent: *", "Disallow: /admin/", "Disallow: /api/", "Allow: /"].join("\n"),
      },
    ],
  },
} as const;

const filterButtonClass = (active: boolean): string =>
  [
    "inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition-all duration-200 cursor-pointer",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
    active
      ? "bg-primary text-primary-content shadow-sm"
      : "bg-base-content/5 text-base-content/70 hover:bg-base-content/10 hover:text-base-content",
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

const ruleCell = (row: VerdictRow): ReactElement => (
  <InlineCode className="break-all">{ruleText(row.rule)}</InlineCode>
);

/**
 * The classes of a column that only a wide screen shows. On a phone, the crawler cell shows the
 * group and the rule, so the table keeps two columns and does not scroll sideways.
 */
const wideOnly = "hidden sm:table-cell";

const sourceText = (result: RobotsTest): string => {
  if (result.target === null) {
    return m.default_rules_from_the_pasted_text_e13e3321();
  }
  const host = displayText(result.target.host);
  return result.found
    ? m.default_rules_from_url_49cded98({ url: `${host}/robots.txt` })
    : m.default_no_robots_txt_on_domain_the_9bf3c1be({ domain: host });
};

/**
 * True when the focus is still where a submit leaves it: on the page or on a submit button. A
 * visitor who moved to another control during the request keeps the page and the focus.
 */
const focusIsIdle = (active: Element | null): boolean =>
  active === null ||
  active === document.body ||
  (active instanceof HTMLButtonElement && active.type === "submit");

/** The verdicts of a test. Each value of the site is text. */
export const RobotsResult = ({
  result,
  locale = "en",
  reveal = false,
}: {
  readonly result: RobotsTest;
  readonly locale?: Locale | undefined;
  /** True for the answer to the last submit. Only that result may move the page. */
  readonly reveal?: boolean | undefined;
}): ReactElement => {
  const [filter, setFilter] = useState<VerdictFilter>("all");
  const copy = robotsCopy[locale];
  const total = result.verdicts.length;
  const allowed = result.verdicts.filter((verdict) => verdict.access === "allow").length;
  const blocked = total - allowed;
  const allowedPercent = total === 0 ? 0 : Math.round((allowed / total) * 100);
  const visible =
    filter === "all"
      ? result.verdicts
      : result.verdicts.filter((verdict) => verdict.access === filter);
  const rows = verdictRows(visible);
  const groupCell = (row: VerdictRow): string =>
    row.ownGroups ? copy.ownGroups : groupText(row.group);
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
  return (
    <section ref={section} id="robots-result" aria-live="polite" className="mt-10">
      <DisplayHeading
        level="h2"
        size="sm"
        editorial
        id="robots-result-heading"
        tabIndex={-1}
        className="outline-none"
      >
        {m.default_allowed_of_total_ai_crawlers_may_814ff45d({
          allowed,
          total,
          path: displayText(result.path),
        })}
      </DisplayHeading>
      <p id="robots-source" className="mt-2 text-base-content/80">
        {sourceText(result)}
      </p>
      {total > 0 && (
        <div className="mt-5 space-y-3">
          <div
            aria-hidden="true"
            className="flex h-2 w-full overflow-hidden rounded-full bg-base-content/10"
          >
            {allowed > 0 && (
              <div
                className="bg-success transition-all duration-300"
                style={{ width: `${allowedPercent}%` }}
              />
            )}
            {blocked > 0 && (
              <div
                className="bg-error transition-all duration-300"
                style={{ width: `${100 - allowedPercent}%` }}
              />
            )}
          </div>
          <div
            role="group"
            aria-label={copy.filterLabel}
            className="flex flex-wrap items-center gap-2"
          >
            {(
              [
                { id: "all", label: copy.all, count: total },
                { id: "allow", label: copy.allowed, count: allowed },
                { id: "disallow", label: copy.blocked, count: blocked },
              ] as const
            ).map((option) => (
              <button
                key={option.id}
                type="button"
                data-verdict-filter={option.id}
                aria-pressed={filter === option.id}
                onClick={() => setFilter(option.id)}
                className={filterButtonClass(filter === option.id)}
              >
                <span>{option.label}</span>
                <span
                  className={
                    filter === option.id
                      ? "tabular-nums text-primary-content/85"
                      : "tabular-nums text-base-content/65"
                  }
                >
                  {option.count}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      {rows.length === 0 && total > 0 ? (
        <p className="mt-6 text-sm text-base-content/70">{copy.noMatchingFilter}</p>
      ) : (
        <div className="mt-6 overflow-x-auto" tabIndex={0}>
          <Table
            id="robots-verdicts"
            rows={rows}
            rowId={(row) => `robots-verdict-${row.agents[0] ?? ""}`}
            columns={[
              {
                label: m.default_crawler_a0f53999(),
                render: (row) => (
                  <>
                    {row.agents.length === 1 ? (
                      <span className="font-semibold">{row.agents[0]}</span>
                    ) : (
                      <>
                        <span className="font-semibold">{copy.crawlers(row.agents.length)}</span>
                        <span className="mt-0.5 block text-xs text-base-content/75">
                          {row.agents.join(", ")}
                        </span>
                      </>
                    )}
                    <dl className="mt-2 space-y-1.5 text-xs sm:hidden">
                      <div>
                        <dt className="text-base-content/65">{m.default_group_c4d1c84a()}</dt>
                        <dd>{groupCell(row)}</dd>
                      </div>
                      <div>
                        <dt className="text-base-content/65">
                          {m.default_deciding_rule_d715fa7a()}
                        </dt>
                        <dd>{ruleCell(row)}</dd>
                      </div>
                    </dl>
                  </>
                ),
              },
              {
                label: m.default_access_94dc3a29(),
                render: (verdict) =>
                  verdict.access === "allow" ? (
                    <Badge variant="green" icon="ph-check-bold">
                      {m.default_allowed_a12a43e5()}
                    </Badge>
                  ) : (
                    <Badge variant="red" icon="ph-x-bold">
                      {m.default_blocked_fb406dbd()}
                    </Badge>
                  ),
              },
              {
                label: m.default_group_c4d1c84a(),
                className: wideOnly,
                render: groupCell,
              },
              {
                label: m.default_deciding_rule_d715fa7a(),
                className: wideOnly,
                render: ruleCell,
              },
            ]}
          />
        </div>
      )}
    </section>
  );
};

const robotsView = (view: ToolView | null): RobotsView | null =>
  view?.kind === "robots" ? view : null;

type FormProps = {
  readonly locale: Locale;
  readonly input: RobotsView["input"] | undefined;
  readonly loading: boolean;
  readonly submit: ReturnType<typeof useModeTool>["submit"];
};

/** The value of a field after a post of the same mode, else empty. */
const valueOf = (
  input: RobotsView["input"] | undefined,
  action: "fetch" | "paste",
  field: "url" | "path" | "body",
): string => (input?.action === action ? input[field] : "");

const FetchForm = ({ input, loading, submit }: FormProps): ReactElement => (
  <form
    id="robots-fetch-form"
    method="post"
    onSubmit={submit}
    className="grid gap-4 sm:grid-cols-[2fr_1fr_auto] sm:items-end"
  >
    <input type="hidden" name="_action" value="fetch" />
    <UrlInput
      id="fetch_url"
      name="fetch[url]"
      value={valueOf(input, "fetch", "url")}
      label={m.web_domain_24b258a7()}
      placeholder="example.com"
      required
    />
    <FormInput
      id="fetch_path"
      name="fetch[path]"
      value={valueOf(input, "fetch", "path")}
      label={m.web_path_optional_f9a18deb()}
      placeholder="/blog"
      maxLength={2048}
    />
    <Button
      type="submit"
      variant="primary"
      loading={loading}
      trailingIcon="ph-arrow-right-bold"
      className="sm:min-w-32"
    >
      {m.default_test_4cd16867()}
    </Button>
  </form>
);

const PasteForm = ({ locale, input, loading, submit }: FormProps): ReactElement => {
  const [sample, setSample] = useState<{ readonly key: number; readonly body: string } | null>(
    null,
  );
  const copy = robotsCopy[locale];
  const initialBody = sample === null ? valueOf(input, "paste", "body") : sample.body;
  return (
    <form id="robots-paste-form" method="post" onSubmit={submit} className="grid gap-4">
      <input type="hidden" name="_action" value="paste" />
      <ToolSampleBar
        heading={copy.sampleHeading}
        samples={copy.samples}
        attribute="data-robots-sample"
        onSelect={(body) => setSample((previous) => ({ key: (previous?.key ?? 0) + 1, body }))}
      />
      <FormTextarea
        key={sample?.key ?? 0}
        id="paste_body"
        name="paste[body]"
        value={initialBody}
        label={m.default_robots_txt_contents_59d969da()}
        rows={10}
        mono
        placeholder={pastePlaceholder}
      />
      <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <FormInput
          id="paste_path"
          name="paste[path]"
          value={valueOf(input, "paste", "path")}
          label={m.web_path_optional_f9a18deb()}
          placeholder="/blog"
          maxLength={2048}
        />
        <Button
          type="submit"
          variant="primary"
          loading={loading}
          trailingIcon="ph-arrow-right-bold"
          className="sm:min-w-32"
        >
          {m.default_test_4cd16867()}
        </Button>
      </div>
    </form>
  );
};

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
  const forms: FormProps = {
    locale,
    input: tool.input,
    loading: tool.loading,
    submit: tool.submit,
  };
  return (
    <section
      aria-labelledby="robots-tester-heading"
      className="content-product px-4 sm:px-6 pb-16 sm:pb-24"
    >
      <ToolIntro
        locale={locale}
        headingId="robots-tester-heading"
        title={m.default_robots_txt_tester_for_ai_crawlers_a90e70ab()}
        intro={m.default_enter_a_domain_or_paste_a_20841e76()}
      />
      <Card size="lg" className="mt-10">
        <Tabs
          id="robots-mode-tabs"
          mode="toggle"
          wrap
          ariaLabel={m.default_robots_txt_source_04c288bd()}
          tabs={[
            {
              id: "fetch",
              label: m.default_fetch_from_a_site_1c7d1c9b(),
              icon: "ph-globe-duotone",
            },
            {
              id: "paste",
              label: m.default_paste_robots_txt_39d2d281(),
              icon: "ph-clipboard-text-duotone",
            },
          ]}
          active={tool.mode}
          onChange={tool.changeMode}
          className="mb-6"
        />
        {tool.mode === "fetch" ? <FetchForm {...forms} /> : <PasteForm {...forms} />}
        <ToolFormError id="robots-form" notice={tool.notice} />
      </Card>
      <ToolFailureCallout id="robots-error" notice={tool.notice} />
      {tool.result !== null && (
        <RobotsResult
          key={`${tool.result.target?.host ?? "paste"}:${tool.result.path}:${tool.result.verdicts.length}`}
          result={tool.result}
          locale={locale}
          reveal={tool.fresh}
        />
      )}
      <ToolScanCta
        id="robots-scan-cta"
        locale={locale}
        domain={
          // The submitted URL keeps the spelling that the scan API reads.
          tool.result?.target === undefined ||
          tool.result.target === null ||
          tool.resultInput === undefined
            ? null
            : scanDomainOf(tool.resultInput.url, tool.result.target.origin)
        }
        tool="robots"
        checkpointCount={checkpointCount}
      />
    </section>
  );
};
