/**
 * The structured data validator. A port of `StructuredDataValidatorLive`: a
 * fetch form and a paste form behind a mode toggle, a summary, and one card
 * for each JSON-LD block with its types, issues and parse error.
 */
import { m, type Locale } from "@isagentready/i18n";
import type { StructuredDataCheck } from "@isagentready/tools/wire";
import type { ReactElement, ReactNode } from "react";
import { productPageClass } from "../page-intro.tsx";
import { structuredDataNotice } from "./copy.ts";
import { boundedList, displayText, scanDomainOf } from "./display.ts";
import { ModeToolCard, ToolField, type ToolSample } from "./fields.tsx";
import { HiddenItems, resultHeadingClass, ToolIntro, ToolScanCta } from "./parts.tsx";
import { useModeTool } from "./use-mode-tool.ts";
import type { StructuredDataView, ToolView } from "./view.ts";

type Report = StructuredDataCheck["report"];
type Block = Report["blocks"][number];
type Entity = Block["entities"][number];

const pastePlaceholder = `<script type="application/ld+json">
{"@context": "https://schema.org", "@type": "Organization", "name": "Example", "url": "https://example.com"}
</script>`;

const jsonLdScript = (value: Readonly<Record<string, string>>): string =>
  `<script type="application/ld+json">\n${JSON.stringify(value, null, 2)}\n</script>`;

/** The samples of the paste form. The second one misses properties that the scanner expects. */
const schemaSamples = (): ReadonlyArray<ToolSample> => [
  {
    id: "valid-org",
    label: m.web_valid_organization_a1e90432(),
    body: jsonLdScript({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: m.web_example_co_3a859543(),
      url: "https://example.com",
    }),
  },
  {
    id: "missing-fields",
    label: m.web_article_with_missing_fields_09cab5c6(),
    body: jsonLdScript({
      "@context": "https://schema.org",
      "@type": "Article",
      headline: m.web_how_ai_agents_read_your_site_8c5d363f(),
    }),
  },
];

/** `block_issue_count/1`: a broken block is one issue. */
const blockIssueCount = (block: Block): number =>
  block.status === "ok"
    ? block.duplicateTypes.length +
      block.entities.reduce(
        (total, entity) => total + entity.missing.length + entity.empty.length,
        0,
      )
    : 1;

const summaryText = (report: Report): string =>
  report.blocks.length === 0
    ? m.default_no_json_ld_found_4701e6f9()
    : `${m.default_count_json_ld_block_bf8c16d1({ count: report.blocks.length })}, ${m.default_count_issue_55c42f9e({ count: report.issueCount })}`;

const sourceText = (url: string | null): string =>
  url === null
    ? m.default_json_ld_from_the_pasted_input_28ba3e52()
    : m.default_json_ld_from_url_d87f95ee({ url: displayText(url.replace(/^https:\/\//, "")) });

/** `property_list/1`: the properties of each type, without repeats. */
const propertyList = (entries: Entity["missing"]): string =>
  displayText([...new Set(entries.flatMap(([, properties]) => properties))].join(", "));

const reasonText = (reason: "unexpected_character" | "unexpected_end"): string =>
  reason === "unexpected_end"
    ? m.web_unexpected_end_of_input_60fee24e()
    : m.web_unexpected_character_4731489b();

/** A type, an identifier or an error position of the site, as text. */
const CodeChip = ({
  muted = false,
  children,
}: {
  readonly muted?: boolean | undefined;
  readonly children: ReactNode;
}): ReactElement => (
  <code
    className={`max-w-full rounded-md bg-base-300 px-[7px] py-[3px] font-mono text-[11px] leading-3.5 break-all sm:px-2 sm:text-[13px] sm:leading-[18px] ${
      muted ? "text-base-content sm:text-muted" : "text-base-content"
    }`}
  >
    {children}
  </code>
);

const PropertyIssue = ({ children }: { readonly children: string }): ReactElement => (
  <p className="flex items-start gap-2 text-sm leading-5 text-base-content">
    <span
      className="ph-warning-circle-bold mt-0.5 size-4 shrink-0 text-score-mid-text"
      aria-hidden="true"
    />
    <span className="min-w-0 break-words">{children}</span>
  </p>
);

const EntityItem = ({ entity }: { readonly entity: Entity }): ReactElement => {
  const types = boundedList(entity.types);
  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        {types.shown.map((type, index) => (
          <CodeChip key={index}>{displayText(type)}</CodeChip>
        ))}
        {entity.types.length === 0 && (
          <span className="text-sm leading-5 text-muted">{m.default_no_type_a7f677b0()}</span>
        )}
        {entity.id !== null && <CodeChip muted>{displayText(entity.id)}</CodeChip>}
      </div>
      <HiddenItems count={types.hidden} />
      {entity.missing.length > 0 && (
        <PropertyIssue>
          {m.default_missing_properties_ff66b66d({ properties: propertyList(entity.missing) })}
        </PropertyIssue>
      )}
      {entity.empty.length > 0 && (
        <PropertyIssue>
          {m.default_empty_properties_cb7fd726({ properties: propertyList(entity.empty) })}
        </PropertyIssue>
      )}
    </li>
  );
};

const statusTones = {
  valid: {
    icon: "ph-check-bold",
    className: "border-score-high/40 bg-score-high-tint text-score-high-text",
  },
  warning: {
    icon: "ph-warning-bold",
    className: "border-score-mid/50 bg-score-mid-tint text-score-mid-text",
  },
  error: {
    icon: "ph-x-bold",
    className: "border-score-low/30 bg-score-low-tint text-score-low-text",
  },
} as const;

const blockStatus = (
  block: Block,
): { readonly tone: keyof typeof statusTones; readonly label: string } => {
  if (block.status === "invalid_json") {
    return { tone: "error", label: m.default_invalid_json_ac2181c0() };
  }
  if (block.status === "no_schema_context") {
    return { tone: "warning", label: m.default_no_schema_org_context_9031ba18() };
  }
  const issues = blockIssueCount(block);
  return issues === 0
    ? { tone: "valid", label: m.default_no_issues_a2367cf0() }
    : { tone: "warning", label: m.default_count_issue_55c42f9e({ count: issues }) };
};

const BlockStatusBadge = ({ block }: { readonly block: Block }): ReactElement => {
  const { tone, label } = blockStatus(block);
  const { icon, className } = statusTones[tone];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs leading-4 font-semibold sm:gap-[5px] sm:px-2.5 sm:py-[3px] sm:text-[13px] ${className}`}
    >
      <span className={`size-3 shrink-0 ${icon}`} aria-hidden="true" />
      {label}
    </span>
  );
};

const BlockCard = ({ block }: { readonly block: Block }): ReactElement => {
  const entities = boundedList(block.entities);
  return (
    <div
      id={`schema-block-${block.index}`}
      className="flex min-w-0 flex-col gap-3.5 rounded-2xl border border-border bg-base-200 p-4 sm:px-6 sm:py-[22px]"
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 sm:gap-x-3">
        <h3 className="text-base leading-5 font-bold text-base-content">
          {m.default_block_index_ba9f324b({ index: block.index })}
        </h3>
        <BlockStatusBadge block={block} />
      </div>
      {block.error !== null && (
        <p className="flex">
          <CodeChip>
            {m.default_line_line_column_column_message_7ec6cb83({
              line: block.error.line,
              column: block.error.column,
              message: reasonText(block.error.reason),
            })}
          </CodeChip>
        </p>
      )}
      {block.status === "no_schema_context" && (
        <p className="text-sm leading-[22px] text-muted">
          {m.default_this_block_does_not_set_context_2098352a()}
        </p>
      )}
      {block.duplicateTypes.length > 0 && (
        <p className="text-sm leading-5 break-words text-base-content">
          {m.default_duplicate_type_in_this_block_types_05d876aa({
            types: displayText(block.duplicateTypes.join(", ")),
          })}
        </p>
      )}
      {entities.shown.length > 0 && (
        <ul className="flex flex-col gap-2.5 sm:gap-3.5">
          {entities.shown.map((entity, index) => (
            <EntityItem key={index} entity={entity} />
          ))}
        </ul>
      )}
      <HiddenItems count={entities.hidden} />
    </div>
  );
};

/** The report of a validation. Each value of the site is text. */
export const StructuredDataResult = ({
  check,
}: {
  readonly check: StructuredDataCheck;
}): ReactElement => {
  const types = boundedList(check.report.types);
  const blocks = boundedList(check.report.blocks);
  return (
    <section
      id="schema-result"
      aria-live="polite"
      className="flex min-w-0 flex-col gap-2 max-sm:pt-2 sm:gap-4"
    >
      <h2 id="schema-summary" className={resultHeadingClass}>
        {summaryText(check.report)}
      </h2>
      <p
        id="schema-source"
        className="text-sm leading-5 break-words text-base-content/85 sm:text-muted"
      >
        {sourceText(check.url)}
      </p>
      {types.shown.length > 0 && (
        <div className="flex flex-wrap gap-1.5 max-sm:mt-1.5">
          {types.shown.map((type, index) => (
            <code
              key={index}
              className="max-w-full rounded-md bg-base-300 px-2 py-1 font-mono text-xs leading-3.5 break-all text-base-content sm:px-2.5 sm:text-[13px] sm:leading-[18px]"
            >
              {displayText(type)}
            </code>
          ))}
        </div>
      )}
      <HiddenItems count={types.hidden} />
      {blocks.shown.length > 0 && (
        <div className="mt-3 flex flex-col gap-3 sm:mt-2 sm:gap-4">
          {blocks.shown.map((block) => (
            <BlockCard key={block.index} block={block} />
          ))}
        </div>
      )}
      <HiddenItems count={blocks.hidden} />
    </section>
  );
};

const structuredDataView = (view: ToolView | null): StructuredDataView | null =>
  view?.kind === "structured-data" ? view : null;

/**
 * The domain of the scan call to action: the domain of the URL that gave the
 * shown result, after redirects, as the source line names it. A paste has
 * none. A refused submit keeps the result, so the domain comes from the
 * result and its input, not from the last input.
 */
const scanDomain = (
  input: StructuredDataView["input"] | undefined,
  result: StructuredDataCheck | null,
): string | null =>
  input === undefined || result === null || result.url === null
    ? null
    : scanDomainOf(result.url, input.url);

export const StructuredDataPage = ({
  locale,
  checkpointCount,
  initial,
}: {
  readonly locale: Locale;
  readonly checkpointCount: number;
  readonly initial: ToolView | null;
}): ReactElement => {
  const tool = useModeTool(
    "structured-data",
    locale,
    initial,
    structuredDataView,
    structuredDataNotice,
  );
  const { input, result } = tool;
  return (
    <section aria-labelledby="schema-validator-heading" className={productPageClass}>
      <ToolIntro
        locale={locale}
        tool="structured-data"
        headingId="schema-validator-heading"
        title={m.default_structured_data_validator_fe9c320a()}
        intro={m.default_enter_a_page_url_or_paste_1b086e21()}
      />
      <ModeToolCard
        name="schema"
        tool={tool}
        sourceLabel={m.default_json_ld_source_d9201be9()}
        fetchLabel={m.default_fetch_a_page_6afc42dd()}
        pasteLabel={m.default_paste_html_or_json_ld_08983d51()}
        submitLabel={m.default_validate_6db3d58d()}
        fetchFields={(errorId) => (
          <ToolField
            id="fetch_url"
            name="fetch[url]"
            defaultValue={input?.action === "fetch" ? input.url : ""}
            label={m.web_page_url_850c0ae9()}
            placeholder="example.com/products"
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            required
            errorId={errorId}
            className="sm:flex-1"
          />
        )}
        pasteField={{
          label: m.default_html_or_json_ld_700598a2(),
          placeholder: pastePlaceholder,
          samples: schemaSamples(),
          attribute: "data-schema-sample",
          className: "max-sm:max-h-[156px] max-sm:text-[11px] max-sm:leading-[18px]",
        }}
      />
      <div
        className={
          result === null
            ? "contents"
            : "flex flex-col gap-8 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-6"
        }
      >
        {result !== null && <StructuredDataResult check={result} />}
        <ToolScanCta
          id="schema-scan-cta"
          locale={locale}
          domain={scanDomain(tool.resultInput, result)}
          tool="structured-data"
          checkpointCount={checkpointCount}
          placement={result === null ? "wide" : "aside"}
        />
      </div>
    </section>
  );
};
