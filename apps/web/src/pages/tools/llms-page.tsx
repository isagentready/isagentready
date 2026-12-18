/**
 * The llms.txt generator. A port of `LlmsTxtGeneratorLive`: a prefill form,
 * the editable fields, and the llms.txt text with copy and download.
 *
 * With JavaScript a field change renders the text after 300 ms, as the
 * `phx-change` event with `phx-debounce="300"` did. Without JavaScript the
 * fields form has an update button that posts the fields.
 */
import { m, type Locale } from "@isagentready/i18n";
import { CopyButton } from "@isagentready/ui/atoms/copy-button";
import { Button } from "@isagentready/ui/core/button";
import type { LlmsDraft } from "@isagentready/tools/wire";
import { Fragment, useEffect, useRef, useState, type ReactElement } from "react";
import { productPageClass } from "../page-intro.tsx";
import { isInputFailure, llmsNotice, type FailureNotice } from "./copy.ts";
import { displayText, inputHost, scanDomainOf } from "./display.ts";
import { ToolField, ToolTextArea } from "./fields.tsx";
import { ToolFailureCallout, ToolFormError, ToolIntro, ToolScanCta } from "./parts.tsx";
import { renderLlmsText } from "./run-tool.ts";
import { useToolRun } from "./use-tool-run.ts";
import {
  emptyFields,
  llmsFieldLimits,
  type LlmsFields,
  type LlmsView,
  type ToolView,
  type ViewFailure,
} from "./view.ts";

/** The longest existing llms.txt that the page shows: the 64 KiB that the generator reads. */
const maxExistingLength = 64 * 1024;

/** `URI.encode(text, &URI.char_unreserved?/1)`: each byte except `A-Z a-z 0-9 - _ . ~` is escaped. */
const encodeUnreserved = (text: string): string =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** `download_href/1`: a data URL of the text, so the download needs no request. */
export const downloadHref = (text: string): string =>
  `data:text/plain;charset=utf-8,${encodeUnreserved(text)}`;

type Source = {
  readonly domain: string | null;
  readonly host: string;
  readonly draft: LlmsDraft;
};

const sourceOf = (view: LlmsView | null): Source | null => {
  if (view === null || view.reply === null || view.reply._tag !== "Completed") {
    return null;
  }
  const draft = view.reply.result;
  return {
    domain: scanDomainOf(draft.baseUrl, view.input.url),
    host: inputHost(draft.baseUrl),
    draft,
  };
};

/** `source_text/1`. */
const sourceText = (source: Source): string => {
  const domain = displayText(source.host);
  const { sitemapUrl, linkCount } = source.draft;
  return sitemapUrl === null
    ? m.default_prefilled_from_the_homepage_of_domain_bff68e73({ domain })
    : `${m.default_prefilled_from_the_homepage_of_domain_840db521({ domain })} ${m.default_count_link_from_url_3a8e8607({ count: linkCount, url: displayText(sitemapUrl) })}`;
};

/** The existing llms.txt of the site: a note, and the file itself behind a disclosure. */
export const ExistingLlmsTxt = ({ source }: { readonly source: Source }): ReactElement | null => {
  const { existing } = source.draft;
  if (existing === null) {
    return null;
  }
  const values = { domain: displayText(source.host), url: displayText(existing.url) };
  const body = displayText(existing.body, maxExistingLength);
  return (
    <section
      id="llms-existing"
      className="flex items-start gap-2.5 rounded-[12px] bg-score-mid-tint px-3.5 py-3"
    >
      <span
        className="ph-warning-circle-bold mt-0.5 size-[18px] shrink-0 text-score-mid-text"
        aria-hidden="true"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="text-sm leading-[21px] break-words text-base-content">
          {existing.valid
            ? m.default_domain_already_has_an_llms_txt_f0721892(values)
            : m.default_domain_already_has_an_llms_txt_f6ef3806(values)}
        </p>
        <details className="group">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded text-sm leading-5 font-semibold text-base-content pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
            {m.default_current_llms_txt_4f43fcb6()}
            <span
              className="ph-caret-down-bold size-3 transition-transform duration-150 group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <div data-theme="dark" className="relative mt-2 rounded-[12px] bg-base-100">
            <pre className="max-h-80 overflow-y-auto p-3.5 pr-20 font-mono text-xs leading-5 break-words whitespace-pre-wrap text-base-content">
              {body}
            </pre>
            <CopyButton
              text={body}
              snippet="llms-existing"
              withText
              className="absolute! top-2 right-2"
            />
          </div>
        </details>
      </div>
    </section>
  );
};

type TextStats = { readonly lines: number; readonly links: number; readonly chars: number };

const outputStats = (text: string): TextStats => {
  const lines = text.trim() === "" ? 0 : text.trim().split("\n").length;
  const links = text.match(/^- \[[^\]]+\]\([^)]+\)/gm)?.length ?? 0;
  return { lines, links, chars: text.length };
};

const statsText = ({ lines, links, chars }: TextStats): string =>
  [
    m.web_count_line_93372f0d({ count: lines }),
    m.web_count_link_85371903({ count: links }),
    m.web_count_char_d99ce8d7({ count: chars }),
  ].join(", ");

/** The color of a line of the file: a heading, the summary quote, or plain text. */
const lineClass = (line: string): string | undefined => {
  if (line.startsWith("#")) {
    return "text-primary";
  }
  return line.startsWith(">") ? "text-brand-gold" : undefined;
};

const ColoredText = ({ text }: { readonly text: string }): ReactElement => (
  <>
    {text
      .trimEnd()
      .split("\n")
      .map((line, index) => (
        <Fragment key={index}>
          {index > 0 && "\n"}
          {line !== "" && <span className={lineClass(line)}>{line}</span>}
        </Fragment>
      ))}
  </>
);

const darkPillClass =
  "rounded-full! border border-border bg-transparent! px-[18px]! py-[11px]! text-sm! leading-[18px]! font-semibold text-base-content!";

/**
 * The file and its actions. On a phone, the copy button sits in the title bar of the file and
 * the download button has the full width.
 */
const GeneratedFile = ({
  output,
  host,
}: {
  readonly output: string;
  readonly host: string | null;
}): ReactElement => (
  <>
    <div data-theme="dark" className="relative flex flex-col gap-3.5 bg-transparent! sm:gap-[18px]">
      <div className="overflow-hidden rounded-[12px] bg-ink sm:bg-base-100">
        <p className="border-b border-border px-3 py-2 font-mono text-[11px] leading-3.5 text-muted sm:hidden">
          llms.txt
        </p>
        <pre className="p-3 font-mono text-[11px] leading-[18px] break-words whitespace-pre-wrap text-base-content sm:p-[18px] sm:text-[13px] sm:leading-[22px]">
          <ColoredText text={output} />
        </pre>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <a
          id="llms-download"
          href={downloadHref(output)}
          download="llms.txt"
          className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full bg-[#0b6580] px-[18px] py-[11px] text-[15px] leading-[18px] font-semibold text-white transition-[filter] duration-150 hover:brightness-110 max-sm:w-full sm:min-h-10 sm:bg-primary sm:text-sm sm:font-bold sm:text-primary-content"
        >
          <span className="ph-download-simple-bold size-4 shrink-0 sm:hidden" aria-hidden="true" />
          {m.default_download_llms_txt_2dd153b7()}
        </a>
        <CopyButton
          text={output}
          snippet="llms-generated"
          withText
          className={`${darkPillClass} max-sm:absolute max-sm:top-0 max-sm:right-0 max-sm:border-0 max-sm:px-3! max-sm:py-2! max-sm:text-xs! max-sm:leading-3.5!`}
        />
      </div>
    </div>
    <p className="text-[13px] leading-[19px] break-words text-base-content/85 sm:text-[#a3aab9]">
      {m.default_place_the_file_at_the_root_8f7c8dc1({
        url: `https://${displayText(host ?? "example.com")}/llms.txt`,
      })}
    </p>
  </>
);

/** The output card: the text with copy and download, or the hint without a site name. */
export const LlmsOutput = ({
  output,
  host,
  onFillExample,
}: {
  readonly output: string | null;
  readonly host: string | null;
  readonly onFillExample?: (() => void) | undefined;
}): ReactElement => (
  <section
    id="llms-output"
    aria-live="polite"
    className="min-w-0 lg:sticky lg:top-28 lg:self-start"
  >
    <div className="flex flex-col gap-3.5 rounded-[20px] border border-border bg-white p-[18px] shadow-[0_12px_28px_-16px_rgb(22_24_31/12%)] sm:gap-[18px] sm:border-0 sm:bg-ink sm:p-7 sm:shadow-none max-sm:dark:bg-base-200">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 sm:items-center">
        <h2 className="font-display text-[22px] leading-[26px] font-extrabold tracking-[-0.02em] text-base-content sm:text-[28px] sm:leading-8 sm:text-ink-content">
          llms.txt
        </h2>
        {output !== null && (
          <p
            data-llms-stats=""
            className="text-xs leading-4 text-muted tabular-nums sm:text-[#a3aab9]"
          >
            {statsText(outputStats(output))}
          </p>
        )}
      </div>
      {output === null ? (
        <>
          <div className="flex flex-col gap-4">
            <p
              id="llms-name-hint"
              className="text-sm leading-[22px] text-base-content sm:text-ink-content"
            >
              {m.default_add_a_site_name_to_see_f56365b7()}
            </p>
            <pre
              aria-hidden="true"
              data-theme="dark"
              className="rounded-[12px] border border-dashed border-base-content/25 bg-base-100 p-3.5 font-mono text-xs leading-5 break-words whitespace-pre-wrap text-base-content/65 select-none sm:p-[18px] sm:text-[13px] sm:leading-[22px]"
            >
              {m.web_your_site_name_short_summary_of_a451c57a()}
            </pre>
          </div>
          {onFillExample !== undefined && (
            <button
              type="button"
              data-llms-example=""
              onClick={onFillExample}
              className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-full border border-primary px-4 py-[9px] text-[13px] leading-4 font-bold text-primary transition-colors duration-150 hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11 sm:border-card-teal sm:text-card-teal"
            >
              <span className="ph-sparkle-bold size-3.5 shrink-0" aria-hidden="true" />
              {m.web_fill_with_example_119bace8()}
            </button>
          )}
        </>
      ) : (
        <GeneratedFile output={output} host={host} />
      )}
    </div>
  </section>
);

const llmsView = (view: ToolView | null): LlmsView | null => (view?.kind === "llms" ? view : null);

const fieldValues = (form: HTMLFormElement): LlmsFields => {
  const data = new FormData(form);
  const value = (name: string): string => {
    const field = data.get(`llms[${name}]`);
    return typeof field === "string" ? field : "";
  };
  return {
    name: value("name"),
    summary: value("summary"),
    details: value("details"),
    sections: value("sections"),
  };
};

/** Renders the text of the fields 300 ms after the last change, or right away on example fill. */
const useLiveOutput = (
  initial: string | null,
): {
  readonly output: string | null;
  readonly change: (fields: LlmsFields) => void;
  readonly renderNow: (fields: LlmsFields) => void;
  readonly set: (output: string | null) => void;
} => {
  const [output, setOutput] = useState(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(0);
  useEffect(
    () => () => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
      }
    },
    [],
  );
  const render = async (fields: LlmsFields, call: number): Promise<void> => {
    const text = await renderLlmsText({ data: fields }).catch(() => undefined);
    if (call === latest.current && text !== undefined) {
      setOutput(text);
    }
  };
  return {
    output,
    set: (next) => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
      }
      latest.current += 1;
      setOutput(next);
    },
    renderNow: (fields) => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
      }
      latest.current += 1;
      void render(fields, latest.current);
    },
    change: (fields) => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
      }
      latest.current += 1;
      const call = latest.current;
      timer.current = setTimeout(() => void render(fields, call), 300);
    },
  };
};

type LlmsState = {
  readonly tool: ReturnType<typeof useToolRun>;
  readonly live: ReturnType<typeof useLiveOutput>;
  readonly fields: LlmsFields;
  readonly draftKey: number;
  readonly source: Source | null;
  readonly url: string;
  readonly notice: FailureNotice | null;
  /** True when the visitor must correct the domain. */
  readonly invalid: boolean;
  readonly fillExample: () => void;
};

const failureOf = (view: LlmsView | null): ViewFailure | null => {
  const reply = view?.reply ?? null;
  if (reply === null || reply._tag === "Completed") {
    return null;
  }
  return reply._tag === "Failed" ? reply.failure : reply;
};

const exampleFields = (): LlmsFields => ({
  name: m.web_acme_developer_docs_40687bfe(),
  summary: m.web_api_reference_sdk_guides_and_integration_e2f10e0a(),
  details: m.web_all_endpoints_use_json_over_https_ed255671(),
  sections: m.web_documentation_quickstart_https_acme_example_docs_5ac4aa7d(),
});

/** The state of the generator. A completed draft replaces the fields, the text and the source. */
const useLlmsState = (locale: Locale, initial: ToolView | null): LlmsState => {
  const first = llmsView(initial);
  const live = useLiveOutput(first?.output ?? null);
  const [fields, setFields] = useState<LlmsFields>(first?.input.fields ?? emptyFields);
  const [draftKey, setDraftKey] = useState(0);
  const [source, setSource] = useState<Source | null>(sourceOf(first));
  const tool = useToolRun("llms", locale, initial, (next) => {
    const drafted = llmsView(next);
    if (drafted?.reply?._tag === "Completed") {
      setFields(drafted.input.fields);
      live.set(drafted.output);
      setDraftKey((key) => key + 1);
      setSource(sourceOf(drafted));
    }
  });
  const view = llmsView(tool.view);
  const failure = failureOf(view);
  return {
    tool,
    live,
    fields,
    draftKey,
    source,
    url: (view ?? first)?.input.url ?? "",
    notice: failure === null ? null : llmsNotice(failure, view?.input.url ?? ""),
    invalid: failure !== null && isInputFailure(failure),
    fillExample: () => {
      const sample = exampleFields();
      setSource(null);
      setFields(sample);
      setDraftKey((key) => key + 1);
      live.renderNow(sample);
    },
  };
};

/** The surface of a card on a phone. A wide screen shows the prefill form and the fields in one card. */
const phoneCardClass =
  "max-sm:rounded-2xl max-sm:border max-sm:border-border max-sm:bg-base-200 max-sm:p-4";

/** An empty text area starts at its design height. A filled one is as high as its text. */
const editorAreaClass = (value: string, emptyHeight: string): string =>
  value === "" ? emptyHeight : "";

const editorTextClass =
  "px-3 py-[11px] text-[15px] leading-[21px] sm:px-3.5 sm:py-3 sm:leading-[22px]";

/** The editable fields. A change renders the text; without JavaScript the button posts them. */
const FieldsForm = ({
  state: { draftKey, fields, live, url },
}: {
  readonly state: Pick<LlmsState, "fields" | "draftKey" | "live" | "url">;
}): ReactElement => (
  <form
    key={draftKey}
    id="llms-fields-form"
    method="post"
    className="flex flex-col gap-3.5 sm:gap-[18px]"
    onChange={(event) => live.change(fieldValues(event.currentTarget))}
    onSubmit={(event) => {
      event.preventDefault();
      live.change(fieldValues(event.currentTarget));
    }}
  >
    <input type="hidden" name="_action" value="update" />
    <input type="hidden" name="fetch[url]" value={url} />
    <ToolField
      id="llms_name"
      name="llms[name]"
      size="editor"
      defaultValue={fields.name}
      label={m.web_site_name_33f8b40b()}
      placeholder="Example"
      maxLength={llmsFieldLimits.name}
    />
    <ToolTextArea
      id="llms_summary"
      name="llms[summary]"
      defaultValue={fields.summary}
      label={m.default_summary_4ab71aad()}
      rows={2}
      maxLength={llmsFieldLimits.summary}
      className={`${editorTextClass} ${editorAreaClass(fields.summary, "min-h-[84px]")}`}
    />
    <ToolTextArea
      id="llms_details"
      name="llms[details]"
      defaultValue={fields.details}
      label={m.default_details_optional_42623b4e()}
      rows={2}
      maxLength={llmsFieldLimits.details}
      className={`${editorTextClass} ${editorAreaClass(fields.details, "min-h-[84px]")}`}
    />
    <ToolTextArea
      id="llms_sections"
      name="llms[sections]"
      defaultValue={fields.sections}
      label={m.default_sections_markdown_heading_then_title_url_a05959c6()}
      rows={8}
      spellCheck={false}
      maxLength={llmsFieldLimits.sections}
      className={`max-h-[36rem] p-[11px] font-mono text-[11px] leading-[18px] sm:px-3.5 sm:py-3 sm:text-[13px] sm:leading-[22px] ${editorAreaClass(fields.sections, "min-h-[200px]")}`}
    />
    <noscript>
      <Button type="submit" variant="secondary" shape="default">
        {m.web_update_llms_txt_becb9180()}
      </Button>
    </noscript>
  </form>
);

const PrefillForm = ({ state }: { readonly state: LlmsState }): ReactElement => (
  <div className={`flex flex-col gap-3 ${phoneCardClass}`}>
    <form
      id="llms-fetch-form"
      method="post"
      onSubmit={state.tool.submit}
      className="flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-2.5"
    >
      <input type="hidden" name="_action" value="fetch" />
      <ToolField
        id="fetch_url"
        name="fetch[url]"
        size="editor"
        defaultValue={state.url}
        label={m.web_domain_24b258a7()}
        placeholder="example.com"
        inputMode="url"
        autoCapitalize="none"
        spellCheck={false}
        required
        errorId={state.invalid ? "llms-form-error" : undefined}
        className="sm:flex-1"
      />
      <Button
        type="submit"
        variant="primary"
        shape="default"
        loading={state.tool.loading}
        trailingIcon="ph-arrow-right-bold"
        className="h-12 w-full shrink-0 border border-transparent text-[15px] leading-[18px] font-semibold sm:w-auto sm:border-(--field-border) sm:bg-transparent sm:px-[18px] sm:text-sm sm:font-bold sm:text-base-content sm:hover:border-base-content sm:[&>.ph-arrow-right-bold]:hidden"
      >
        {m.default_prefill_from_site_bfb92a92()}
      </Button>
    </form>
    <ToolFormError id="llms-form" notice={state.notice} />
  </div>
);

export const LlmsPage = ({
  locale,
  checkpointCount,
  initial,
}: {
  readonly locale: Locale;
  readonly checkpointCount: number;
  readonly initial: ToolView | null;
}): ReactElement => {
  const state = useLlmsState(locale, initial);
  const { source, notice } = state;
  return (
    <section aria-labelledby="llms-generator-heading" className={productPageClass}>
      <ToolIntro
        locale={locale}
        tool="llms"
        headingId="llms-generator-heading"
        title={m.default_llms_txt_generator_050d8774()}
        leadBeside="header"
        intro={m.default_llms_txt_gives_ai_agents_a_56a1adcf()}
      />
      <div className="flex flex-col gap-4 sm:gap-6 lg:grid lg:grid-cols-2 lg:items-start">
        <div className="flex min-w-0 flex-col gap-4 sm:gap-[18px] sm:rounded-[20px] sm:border sm:border-border sm:bg-base-200 sm:p-7 sm:[&_label]:leading-5">
          <PrefillForm state={state} />
          <ToolFailureCallout id="llms-error" notice={notice} />
          {source !== null && <ExistingLlmsTxt source={source} />}
          {source !== null && (
            <p id="llms-source" className="text-[13px] leading-[19px] break-words text-muted">
              {sourceText(source)}
            </p>
          )}
          <div
            className={`flex flex-col gap-3.5 max-sm:mt-2 sm:gap-[18px] sm:border-t sm:border-border sm:pt-5 ${phoneCardClass}`}
          >
            <h2 className="font-display text-[22px] leading-[26px] font-extrabold tracking-[-0.02em] text-base-content sm:text-[28px] sm:leading-8">
              {m.default_fields_e46f8b5a()}
            </h2>
            <FieldsForm state={state} />
          </div>
        </div>
        <LlmsOutput
          output={state.live.output}
          host={source?.host ?? null}
          onFillExample={state.fillExample}
        />
      </div>
      <ToolScanCta
        id="llms-scan-cta"
        locale={locale}
        domain={source?.domain ?? null}
        tool="llms"
        checkpointCount={checkpointCount}
      />
    </section>
  );
};
