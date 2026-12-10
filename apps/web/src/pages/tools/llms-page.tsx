/**
 * The llms.txt generator. A port of `LlmsTxtGeneratorLive`: a prefill form,
 * the editable fields, and the llms.txt text with copy and download.
 *
 * With JavaScript a field change renders the text after 300 ms, as the
 * `phx-change` event with `phx-debounce="300"` did. Without JavaScript the
 * fields form has an update button that posts the fields.
 */
import { m, type Locale } from "@isagentready/i18n";
import { Callout } from "@isagentready/ui/atoms/callout";
import { CodeBlock } from "@isagentready/ui/atoms/code-block";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import { FormInput } from "@isagentready/ui/forms/form-input";
import { FormTextarea } from "@isagentready/ui/forms/form-textarea";
import { UrlInput } from "@isagentready/ui/forms/url-input";
import type { LlmsDraft } from "@isagentready/tools/wire";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { llmsNotice, type FailureNotice } from "./copy.ts";
import { displayText, inputHost, scanDomainOf } from "./display.ts";
import { ToolFailureCallout, ToolFormError, ToolIntro, ToolScanCta } from "./parts.tsx";
import { renderLlmsText } from "./run-tool.ts";
import { useToolRun } from "./use-tool-run.ts";
import {
  emptyFields,
  llmsFieldLimits,
  type LlmsFields,
  type LlmsView,
  type ToolView,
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

/** The existing llms.txt of the site. Each value of the site is text. */
export const ExistingLlmsTxt = ({ source }: { readonly source: Source }): ReactElement | null => {
  const { existing } = source.draft;
  if (existing === null) {
    return null;
  }
  const values = { domain: displayText(source.host), url: displayText(existing.url) };
  return (
    <section id="llms-existing" className="mt-8">
      <Callout type={existing.valid ? "note" : "warning"}>
        <p className="break-words">
          {existing.valid
            ? m.default_domain_already_has_an_llms_txt_f0721892(values)
            : m.default_domain_already_has_an_llms_txt_f6ef3806(values)}
        </p>
      </Callout>
      <CodeBlock
        code={displayText(existing.body, maxExistingLength)}
        language="plain"
        title={m.default_current_llms_txt_4f43fcb6()}
        snippet="llms-existing"
        wrap
        className="mt-4"
      />
    </section>
  );
};

/** The output column: the text with copy and download, or the hint without a site name. */
const llmsCopy = {
  en: {
    fillExample: "Fill with example",
    lines: (count: number) => `${count} ${count === 1 ? "line" : "lines"}`,
    links: (count: number) => `${count} ${count === 1 ? "link" : "links"}`,
    chars: (count: number) => `${count} chars`,
    previewPlaceholder:
      "# Your site name\n\n> Short summary of what you offer.\n\n## Documentation\n- [Getting started](https://example.com/docs): Quick overview",
    exampleFields: {
      name: "Acme Developer Docs",
      summary: "API reference, SDK guides and integration tutorials for the Acme platform.",
      details: "All endpoints use JSON over HTTPS. Public docs update with each release.",
      sections: [
        "## Documentation",
        "- [Quickstart](https://acme.example/docs/quickstart): Make your first request in five minutes",
        "- [API Reference](https://acme.example/docs/api): Endpoints, authentication and error codes",
        "",
        "## Guides",
        "- [Webhooks](https://acme.example/docs/webhooks): Verify signatures and handle retries",
      ].join("\n"),
    },
  },
  nl: {
    fillExample: "Vul voorbeeld in",
    lines: (count: number) => `${count} ${count === 1 ? "regel" : "regels"}`,
    links: (count: number) => `${count} ${count === 1 ? "link" : "links"}`,
    chars: (count: number) => `${count} tekens`,
    previewPlaceholder:
      "# Je sitenaam\n\n> Korte samenvatting van wat je aanbiedt.\n\n## Documentatie\n- [Aan de slag](https://example.com/docs): Kort overzicht",
    exampleFields: {
      name: "Acme Documentatie",
      summary: "API-referentie, SDK-handleidingen en integratiegidsen voor het Acme-platform.",
      details:
        "Alle endpoints gebruiken JSON via HTTPS. Openbare docs worden bij elke release bijgewerkt.",
      sections: [
        "## Documentatie",
        "- [Snelstart](https://acme.example/docs/quickstart): Doe je eerste verzoek in vijf minuten",
        "- [API-referentie](https://acme.example/docs/api): Endpoints, authenticatie en foutcodes",
        "",
        "## Gidsen",
        "- [Webhooks](https://acme.example/docs/webhooks): Verifieer handtekeningen en herpogingen",
      ].join("\n"),
    },
  },
} as const;

const outputStats = (
  text: string,
): { readonly lines: number; readonly links: number; readonly chars: number } => {
  const lines = text.trim() === "" ? 0 : text.trim().split("\n").length;
  const links = text.match(/^- \[[^\]]+\]\([^)]+\)/gm)?.length ?? 0;
  return { lines, links, chars: text.length };
};

export const LlmsOutput = ({
  output,
  host,
  locale = "en",
  onFillExample,
}: {
  readonly output: string | null;
  readonly host: string | null;
  readonly locale?: Locale | undefined;
  readonly onFillExample?: (() => void) | undefined;
}): ReactElement => {
  const copy = llmsCopy[locale];
  const stats = output === null ? null : outputStats(output);
  return (
    <section id="llms-output" aria-live="polite" className="lg:sticky lg:top-28 lg:self-start">
      <Card size="lg" surface="elevated">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <DisplayHeading level="h2" size="sm" editorial>
            llms.txt
          </DisplayHeading>
          {stats !== null && (
            <div
              data-llms-stats=""
              className="flex flex-wrap items-center gap-2 text-xs text-base-content/65 tabular-nums"
            >
              <span>{copy.lines(stats.lines)}</span>
              <span aria-hidden="true">{"\u00b7"}</span>
              <span>{copy.links(stats.links)}</span>
              <span aria-hidden="true">{"\u00b7"}</span>
              <span>{copy.chars(stats.chars)}</span>
            </div>
          )}
        </div>
        {output === null ? (
          <div className="mt-6 space-y-4">
            <p id="llms-name-hint" className="text-sm text-base-content/75 leading-relaxed">
              {m.default_add_a_site_name_to_see_f56365b7()}
            </p>
            <pre
              aria-hidden="true"
              className="rounded-xl border border-dashed border-base-content/15 bg-base-100/70 p-4 font-mono text-xs text-base-content/65 whitespace-pre-wrap select-none"
            >
              {copy.previewPlaceholder}
            </pre>
            {onFillExample !== undefined && (
              <Button
                type="button"
                data-llms-example=""
                variant="outline"
                size="sm"
                icon="ph-sparkle-bold"
                onClick={onFillExample}
              >
                {copy.fillExample}
              </Button>
            )}
          </div>
        ) : (
          <>
            <CodeBlock
              code={output}
              language="plain"
              title="llms.txt"
              snippet="llms-generated"
              wrap
              className="mt-6"
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                id="llms-download"
                href={downloadHref(output)}
                download="llms.txt"
                variant="secondary"
                icon="ph-download-simple-bold"
              >
                {m.default_download_llms_txt_2dd153b7()}
              </Button>
            </div>
            <p className="mt-4 text-sm text-base-content/75 break-words">
              {m.default_place_the_file_at_the_root_8f7c8dc1({
                url: `https://${displayText(host ?? "example.com")}/llms.txt`,
              })}
            </p>
          </>
        )}
      </Card>
    </section>
  );
};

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
  readonly fillExample: () => void;
};

const noticeOf = (view: LlmsView | null): FailureNotice | null => {
  const reply = view?.reply ?? null;
  if (reply === null || reply._tag === "Completed") {
    return null;
  }
  return llmsNotice(reply._tag === "Failed" ? reply.failure : reply, view?.input.url ?? "");
};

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
  return {
    tool,
    live,
    fields,
    draftKey,
    source,
    url: (view ?? first)?.input.url ?? "",
    notice: noticeOf(view),
    fillExample: () => {
      const sample = llmsCopy[locale].exampleFields;
      setSource(null);
      setFields(sample);
      setDraftKey((key) => key + 1);
      live.renderNow(sample);
    },
  };
};

/** The editable fields. A change renders the text; without JavaScript the button posts them. */
const FieldsForm = ({
  state,
}: {
  readonly state: Pick<LlmsState, "fields" | "draftKey" | "live" | "url">;
}): ReactElement => (
  <form
    key={state.draftKey}
    id="llms-fields-form"
    method="post"
    className="mt-6 grid gap-4"
    onChange={(event) => state.live.change(fieldValues(event.currentTarget))}
    onSubmit={(event) => {
      event.preventDefault();
      state.live.change(fieldValues(event.currentTarget));
    }}
  >
    <input type="hidden" name="_action" value="update" />
    <input type="hidden" name="fetch[url]" value={state.url} />
    <FormInput
      id="llms_name"
      name="llms[name]"
      value={state.fields.name}
      label={m.web_site_name_33f8b40b()}
      placeholder="Example"
      maxLength={llmsFieldLimits.name}
    />
    <FormTextarea
      id="llms_summary"
      name="llms[summary]"
      value={state.fields.summary}
      label={m.default_summary_4ab71aad()}
      rows={3}
      maxLength={llmsFieldLimits.summary}
    />
    <FormTextarea
      id="llms_details"
      name="llms[details]"
      value={state.fields.details}
      label={m.default_details_optional_42623b4e()}
      rows={3}
      maxLength={llmsFieldLimits.details}
    />
    <FormTextarea
      id="llms_sections"
      name="llms[sections]"
      value={state.fields.sections}
      label={m.default_sections_markdown_heading_then_title_url_a05959c6()}
      rows={12}
      mono
      maxLength={llmsFieldLimits.sections}
    />
    <noscript>
      <Button type="submit" variant="secondary">
        {m.web_update_llms_txt_becb9180()}
      </Button>
    </noscript>
  </form>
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
  const { tool, source, notice } = state;
  return (
    <section
      aria-labelledby="llms-generator-heading"
      className="content-product px-4 sm:px-6 pb-16 sm:pb-24"
    >
      <ToolIntro
        locale={locale}
        headingId="llms-generator-heading"
        title={m.default_llms_txt_generator_050d8774()}
        intro={m.default_llms_txt_gives_ai_agents_a_56a1adcf()}
      />
      <Card size="lg" className="mt-10">
        <form
          id="llms-fetch-form"
          method="post"
          onSubmit={tool.submit}
          className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end"
        >
          <input type="hidden" name="_action" value="fetch" />
          <UrlInput
            id="fetch_url"
            name="fetch[url]"
            value={state.url}
            label={m.web_domain_24b258a7()}
            placeholder="example.com"
            required
          />
          <Button
            type="submit"
            variant="primary"
            loading={tool.loading}
            trailingIcon="ph-arrow-right-bold"
            className="sm:min-w-32"
          >
            {m.default_prefill_from_site_bfb92a92()}
          </Button>
        </form>
        <ToolFormError id="llms-form" notice={notice} />
      </Card>
      <ToolFailureCallout id="llms-error" notice={notice} />
      {source !== null && (
        <p id="llms-source" className="mt-8 text-base-content/80 break-words">
          {sourceText(source)}
        </p>
      )}
      {source !== null && <ExistingLlmsTxt source={source} />}
      <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-2">
        <Card size="lg">
          <DisplayHeading level="h2" size="sm" editorial>
            {m.default_fields_e46f8b5a()}
          </DisplayHeading>
          <FieldsForm state={state} />
        </Card>
        <LlmsOutput
          output={state.live.output}
          host={source?.host ?? null}
          locale={locale}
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
