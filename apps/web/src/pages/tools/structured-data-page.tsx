/**
 * The structured data validator. A port of `StructuredDataValidatorLive`: a
 * fetch form and a paste form behind a mode toggle, a summary, and one card
 * for each JSON-LD block with its types, issues and parse error.
 */
import { m, type Locale } from "@isagentready/i18n";
import { Badge } from "@isagentready/ui/atoms/badge";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { InlineCode } from "@isagentready/ui/atoms/prose";
import { Tabs } from "@isagentready/ui/atoms/tabs";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import { FormTextarea } from "@isagentready/ui/forms/form-textarea";
import { UrlInput } from "@isagentready/ui/forms/url-input";
import type { StructuredDataCheck } from "@isagentready/tools/wire";
import { useState, type ReactElement } from "react";
import { structuredDataNotice } from "./copy.ts";
import { boundedList, displayText, inputHost } from "./display.ts";
import {
  HiddenItems,
  ToolFailureCallout,
  ToolFormError,
  ToolIntro,
  ToolSampleBar,
  ToolScanCta,
} from "./parts.tsx";
import { useModeTool } from "./use-mode-tool.ts";
import type { StructuredDataView, ToolView } from "./view.ts";

type Report = StructuredDataCheck["report"];
type Block = Report["blocks"][number];
type Entity = Block["entities"][number];

const pastePlaceholder = `<script type="application/ld+json">
{"@context": "https://schema.org", "@type": "Organization", "name": "Example", "url": "https://example.com"}
</script>`;

const schemaCopy = {
  en: {
    sampleHeading: "Try a sample:",
    samples: [
      {
        id: "valid-org",
        label: "Valid Organization",
        body: `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Organization",
  "name": "Example Co",
  "url": "https://example.com"
}
</script>`,
      },
      {
        id: "missing-fields",
        label: "Article with missing fields",
        body: `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": "How AI agents read your site"
}
</script>`,
      },
    ],
  },
  nl: {
    sampleHeading: "Probeer een voorbeeld:",
    samples: [
      {
        id: "valid-org",
        label: "Geldige Organization",
        body: `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Organization",
  "name": "Voorbeeld BV",
  "url": "https://example.com"
}
</script>`,
      },
      {
        id: "missing-fields",
        label: "Article met ontbrekende velden",
        body: `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": "Zo lezen AI-agents je site"
}
</script>`,
      },
    ],
  },
} as const;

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

const EntityItem = ({ entity }: { readonly entity: Entity }): ReactElement => {
  const types = boundedList(entity.types);
  return (
    <li className="grid gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {types.shown.map((type, index) => (
          <InlineCode key={index} className="break-all">
            {displayText(type)}
          </InlineCode>
        ))}
        {entity.types.length === 0 && (
          <span className="text-base-content/80">{m.default_no_type_a7f677b0()}</span>
        )}
        {entity.id !== null && (
          <InlineCode className="break-all">{displayText(entity.id)}</InlineCode>
        )}
      </div>
      <HiddenItems count={types.hidden} />
      {entity.missing.length > 0 && (
        <p className="flex items-start gap-2 text-sm text-base-content/90 break-words">
          <span
            className="ph-warning-circle-bold size-4 text-warning shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span>
            {m.default_missing_properties_ff66b66d({ properties: propertyList(entity.missing) })}
          </span>
        </p>
      )}
      {entity.empty.length > 0 && (
        <p className="flex items-start gap-2 text-sm text-base-content/90 break-words">
          <span
            className="ph-warning-circle-bold size-4 text-warning shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span>
            {m.default_empty_properties_cb7fd726({ properties: propertyList(entity.empty) })}
          </span>
        </p>
      )}
    </li>
  );
};

const BlockStatusBadge = ({ block }: { readonly block: Block }): ReactElement => {
  if (block.status === "invalid_json") {
    return (
      <Badge variant="red" icon="ph-x-bold">
        {m.default_invalid_json_ac2181c0()}
      </Badge>
    );
  }
  if (block.status === "no_schema_context") {
    return (
      <Badge variant="orange" icon="ph-warning-bold">
        {m.default_no_schema_org_context_9031ba18()}
      </Badge>
    );
  }
  const issues = blockIssueCount(block);
  return issues === 0 ? (
    <Badge variant="green" icon="ph-check-bold">
      {m.default_no_issues_a2367cf0()}
    </Badge>
  ) : (
    <Badge variant="orange" icon="ph-warning-bold">
      {m.default_count_issue_55c42f9e({ count: issues })}
    </Badge>
  );
};

const BlockCard = ({ block }: { readonly block: Block }): ReactElement => {
  const entities = boundedList(block.entities);
  return (
    <Card id={`schema-block-${block.index}`}>
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-semibold">{m.default_block_index_ba9f324b({ index: block.index })}</h3>
        <BlockStatusBadge block={block} />
      </div>
      {block.error !== null && (
        <p className="mt-3">
          <InlineCode>
            {m.default_line_line_column_column_message_7ec6cb83({
              line: block.error.line,
              column: block.error.column,
              message: reasonText(block.error.reason),
            })}
          </InlineCode>
        </p>
      )}
      {block.status === "no_schema_context" && (
        <p className="mt-3 text-base-content/80">
          {m.default_this_block_does_not_set_context_2098352a()}
        </p>
      )}
      {block.duplicateTypes.length > 0 && (
        <p className="mt-3 break-words">
          {m.default_duplicate_type_in_this_block_types_05d876aa({
            types: displayText(block.duplicateTypes.join(", ")),
          })}
        </p>
      )}
      {entities.shown.length > 0 && (
        <ul className="mt-4 grid gap-3">
          {entities.shown.map((entity, index) => (
            <EntityItem key={index} entity={entity} />
          ))}
        </ul>
      )}
      <HiddenItems count={entities.hidden} />
    </Card>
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
    <section id="schema-result" aria-live="polite" className="mt-10">
      <DisplayHeading level="h2" size="sm" editorial>
        <span id="schema-summary">{summaryText(check.report)}</span>
      </DisplayHeading>
      <p id="schema-source" className="mt-2 text-base-content/80 break-words">
        {sourceText(check.url)}
      </p>
      {types.shown.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {types.shown.map((type, index) => (
            <InlineCode key={index} className="break-all">
              {displayText(type)}
            </InlineCode>
          ))}
        </div>
      )}
      <HiddenItems count={types.hidden} />
      <div className="mt-6 grid gap-4">
        {blocks.shown.map((block) => (
          <BlockCard key={block.index} block={block} />
        ))}
      </div>
      <HiddenItems count={blocks.hidden} />
    </section>
  );
};

const structuredDataView = (view: ToolView | null): StructuredDataView | null =>
  view?.kind === "structured-data" ? view : null;

/**
 * The domain of the scan call to action: the domain of the target that gave
 * the shown result, without `www.`, as `Target.parse/1` gives it. A paste has
 * none. A refused submit keeps the result, so the domain comes from the input
 * of the result, not from the last input.
 */
const scanDomain = (
  input: StructuredDataView["input"] | undefined,
  result: StructuredDataCheck | null,
): string | null =>
  input === undefined || result === null || result.url === null
    ? null
    : inputHost(input.url).replace(/^www\./, "");

type FormProps = {
  readonly locale: Locale;
  readonly input: StructuredDataView["input"] | undefined;
  readonly loading: boolean;
  readonly submit: ReturnType<typeof useModeTool>["submit"];
};

const FetchForm = ({ input, loading, submit }: FormProps): ReactElement => (
  <form
    id="schema-fetch-form"
    method="post"
    onSubmit={submit}
    className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end"
  >
    <input type="hidden" name="_action" value="fetch" />
    <UrlInput
      id="fetch_url"
      name="fetch[url]"
      value={input?.action === "fetch" ? input.url : ""}
      label={m.web_page_url_850c0ae9()}
      placeholder="example.com/products"
      required
    />
    <Button
      type="submit"
      variant="primary"
      loading={loading}
      trailingIcon="ph-arrow-right-bold"
      className="sm:min-w-32"
    >
      {m.default_validate_6db3d58d()}
    </Button>
  </form>
);

const PasteForm = ({ locale, input, loading, submit }: FormProps): ReactElement => {
  const [sample, setSample] = useState<{ readonly key: number; readonly body: string } | null>(
    null,
  );
  const copy = schemaCopy[locale];
  const initialBody = sample === null ? (input?.action === "paste" ? input.body : "") : sample.body;
  return (
    <form id="schema-paste-form" method="post" onSubmit={submit} className="grid gap-4">
      <input type="hidden" name="_action" value="paste" />
      <ToolSampleBar
        heading={copy.sampleHeading}
        samples={copy.samples}
        attribute="data-schema-sample"
        onSelect={(body) => setSample((previous) => ({ key: (previous?.key ?? 0) + 1, body }))}
      />
      <FormTextarea
        key={sample?.key ?? 0}
        id="paste_body"
        name="paste[body]"
        value={initialBody}
        label={m.default_html_or_json_ld_700598a2()}
        rows={12}
        mono
        placeholder={pastePlaceholder}
      />
      <div>
        <Button
          type="submit"
          variant="primary"
          loading={loading}
          trailingIcon="ph-arrow-right-bold"
          className="sm:min-w-32"
        >
          {m.default_validate_6db3d58d()}
        </Button>
      </div>
    </form>
  );
};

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
  const forms: FormProps = {
    locale,
    input: tool.input,
    loading: tool.loading,
    submit: tool.submit,
  };
  return (
    <section
      aria-labelledby="schema-validator-heading"
      className="content-product px-4 sm:px-6 pb-16 sm:pb-24"
    >
      <ToolIntro
        locale={locale}
        headingId="schema-validator-heading"
        title={m.default_structured_data_validator_fe9c320a()}
        intro={m.default_enter_a_page_url_or_paste_1b086e21()}
      />
      <Card size="lg" className="mt-10">
        <Tabs
          id="schema-mode-tabs"
          mode="toggle"
          wrap
          ariaLabel={m.default_json_ld_source_d9201be9()}
          tabs={[
            { id: "fetch", label: m.default_fetch_a_page_6afc42dd(), icon: "ph-globe-duotone" },
            {
              id: "paste",
              label: m.default_paste_html_or_json_ld_08983d51(),
              icon: "ph-clipboard-text-duotone",
            },
          ]}
          active={tool.mode}
          onChange={tool.changeMode}
          className="mb-6"
        />
        {tool.mode === "fetch" ? <FetchForm {...forms} /> : <PasteForm {...forms} />}
        <ToolFormError id="schema-form" notice={tool.notice} />
      </Card>
      <ToolFailureCallout id="schema-error" notice={tool.notice} />
      {tool.result !== null && <StructuredDataResult check={tool.result} />}
      <ToolScanCta
        id="schema-scan-cta"
        locale={locale}
        domain={scanDomain(tool.resultInput, tool.result)}
        tool="structured-data"
        checkpointCount={checkpointCount}
      />
    </section>
  );
};
