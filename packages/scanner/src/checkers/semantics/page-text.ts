/**
 * The checks on the raw page text: 3.1 (server-side rendered content), 3.5
 * (image alt text), 3.6 (language attribute) and 3.12 (document title).
 *
 * Each check has three steps: `measure` reads the page, `decide` maps the
 * measured inputs to an outcome with the rules of `rules.ts`, and `check`
 * builds the checkpoint with its messages.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { downcase, length, trim } from "../../elixir.ts";
import { type Checkpoint, reasonCode } from "../../checkpoint.ts";
import { visibleText } from "../../helpers.ts";
import { titleText } from "../../html/parser.ts";
import { getAttribute } from "../../html/query.ts";
import { asciiSpace, endAnchor } from "../../regex.ts";
import { limitText } from "../../site-values.ts";
import { elementBlocks } from "../../text-scan.ts";
import type { ElementInfo } from "./document.ts";
import { htmlLangValue, openTags } from "./markup.ts";
import type { SemanticsPage } from "./page.ts";
import { type Award, ratioAward, rules, skipped } from "./rules.ts";

const spaIndicators = ['<div id="root"></div>', '<div id="app"></div>', '<div id="__next"></div>'];

/** The content of the first `<body[^>]*>(.*?)<\/body>` match, or the whole page. */
const bodyContent = (html: string): string => {
  const [block] = elementBlocks(html, "body");
  return block === undefined ? html : Str.slice(html, block.contentStart, block.contentEnd);
};

/** `has_noscript_fallback?/1`: the first `noscript` block has text after `String.trim/1`. */
const hasNoscriptFallback = (html: string): boolean => {
  const [block] = elementBlocks(html, "noscript");
  return block !== undefined && trim(Str.slice(html, block.contentStart, block.contentEnd)) !== "";
};

export interface SsrInputs {
  /** Grapheme clusters of the visible text of the first `body` block. */
  readonly textLength: number;
  readonly noscriptFallback: boolean;
  /** A short body with an empty root element of a client-side application. */
  readonly spaShell: boolean;
}

export const measureSsr = (page: SemanticsPage): SsrInputs => {
  const body = bodyContent(page.html);
  const textLength = length(visibleText(body));
  const lowerBody = downcase(body);
  return {
    textLength,
    noscriptFallback: hasNoscriptFallback(page.html),
    spaShell:
      textLength < rules.ssr.minTextLength &&
      Arr.some(spaIndicators, (indicator) => Str.includes(indicator)(lowerBody)),
  };
};

export type SsrOutcome = keyof typeof rules.ssr.outcomes;

export const decideSsr = (inputs: SsrInputs): SsrOutcome => {
  if (inputs.textLength >= rules.ssr.minTextLength) {
    return "rendered";
  }
  if (inputs.textLength > 0) {
    return inputs.noscriptFallback ? "limitedWithNoscript" : "limited";
  }
  return inputs.spaShell ? "spaShell" : "noText";
};

const ssrDetails: Readonly<Record<SsrOutcome, string>> = {
  rendered: "Body contains %{text_length} characters of visible text (server-side rendered).",
  limitedWithNoscript:
    "Limited visible text (%{text_length} chars) but <noscript> fallback present.",
  limited: "Only %{text_length} characters of visible text found. Content may rely on JavaScript.",
  spaShell: 'Empty SPA shell detected (e.g. <div id="root"></div>). No server-rendered content.',
  noText: "No meaningful visible text found in <body>. Page may require JavaScript to render.",
};

const ssrReason = (inputs: SsrInputs): string => {
  if (inputs.textLength > 0) {
    return "ssr_text_limited";
  }
  return inputs.spaShell ? "ssr_spa_shell" : "ssr_no_visible_text";
};

const ssrWhy =
  "Fetch-only crawlers and non-rendered retrieval cannot depend on client-side JavaScript. Browser agents may combine the rendered DOM, accessibility tree, and screenshots. Meaningful server-rendered HTML keeps core content available across both access modes.";
const ssrReferences = [
  { title: "Build agent-friendly websites", url: "https://web.dev/articles/ai-agent-site-ux" },
  {
    title: "Google JavaScript SEO basics",
    url: "https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics",
  },
];
const ssrCodeExample = `// Next.js - use getServerSideProps for SSR
export async function getServerSideProps() {
  const data = await fetchData();
  return { props: { data } };
}

// Or use generateStaticParams for SSG (App Router)
export async function generateStaticParams() {
  return [{ slug: "about" }, { slug: "contact" }];
}`;

/** 3.1 Server-side rendered content. */
export const checkSsrContent = (page: SemanticsPage): Checkpoint => {
  const inputs = measureSsr(page);
  const outcome = decideSsr(inputs);
  const { status, score } = rules.ssr.outcomes[outcome];
  const passed = status === "pass";
  return {
    id: "3.1",
    name: "Server-side rendered content",
    status,
    score,
    max_score: rules.ssr.maxScore,
    reason_code: reasonCode(status, ssrReason(inputs)),
    observed: {
      text_length: inputs.textLength,
      noscript_fallback: inputs.noscriptFallback,
      spa_shell: inputs.spaShell,
    },
    details: ssrDetails[outcome],
    details_bindings: inputs.textLength > 0 ? { text_length: String(inputs.textLength) } : null,
    recommendation: passed
      ? null
      : "Render meaningful content in the initial HTML with server-side rendering (SSR) or static site generation (SSG). This supports fetch-only crawlers and non-rendered retrieval while giving browser agents a reliable DOM and accessibility tree. See https://web.dev/articles/ai-agent-site-ux for current agent-friendly guidance.",
    why: ssrWhy,
    code_example: passed ? null : ssrCodeExample,
    references: ssrReferences,
  };
};

const altAttribute = new RegExp(`${asciiSpace}alt${asciiSpace}*=${asciiSpace}*["']`, "i");

export interface ImageAltInputs {
  /** The `<img\s[^>]*>` tags of the raw page. */
  readonly images: number;
  readonly withAlt: number;
}

export const measureImageAlt = (page: SemanticsPage): ImageAltInputs => {
  if (page.reading === "document") {
    // `<img alt>` is the same as `<img alt="">`: the image is decorative.
    const elements = Arr.filter(
      page.tree.elements,
      (info) => info.tag === "img" && info.container !== "template",
    );
    return {
      images: elements.length,
      withAlt: Arr.filter(elements, (info) => getAttribute(info.element, "alt") !== undefined)
        .length,
    };
  }
  const images = openTags(page.markup, "img");
  return {
    images: images.length,
    withAlt: Arr.filter(images, (tag) =>
      altAttribute.test(Str.slice(page.html, tag.index, tag.end)),
    ).length,
  };
};

export const decideImageAlt = (inputs: ImageAltInputs): Award =>
  inputs.images === 0 ? skipped : ratioAward(inputs.withAlt / inputs.images, rules.imageAlt);

const altWhy =
  "Some browser agents can inspect screenshots, but image understanding varies by access mode. Descriptive alt text provides a durable machine-readable description of image content and context.";
const altReferences = [
  {
    title: "WCAG Non-text Content",
    url: "https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html",
  },
  {
    title: "MDN img alt attribute",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTML/Element/img#alt",
  },
];

/** 3.5 Image alt text. */
export const checkImageAltText = (page: SemanticsPage): Checkpoint => {
  const inputs = measureImageAlt(page);
  const { status, score } = decideImageAlt(inputs);
  if (status === "skip") {
    return {
      id: "3.5",
      name: "Image alt text",
      status,
      score,
      max_score: 0,
      details: "No <img> tags found - checkpoint skipped.",
      recommendation: null,
      why: altWhy,
      code_example: null,
      references: altReferences,
    };
  }
  const missing = inputs.images - inputs.withAlt;
  const passed = status === "pass";
  return {
    id: "3.5",
    name: "Image alt text",
    status,
    score,
    max_score: rules.imageAlt.maxScore,
    reason_code: reasonCode(status, "image_alt_missing"),
    observed: { images: inputs.images, with_alt: inputs.withAlt, missing },
    ...(missing === 0
      ? {
          details: "All %{total} images have alt attributes.",
          details_bindings: { total: String(inputs.images) },
        }
      : {
          details: "%{with_alt}/%{total} images have alt attributes (%{missing} missing).",
          details_bindings: {
            with_alt: String(inputs.withAlt),
            total: String(inputs.images),
            missing: String(missing),
          },
        }),
    recommendation: passed
      ? null
      : 'Add descriptive alt text to all images. Use alt="" for purely decorative images. Missing alt attributes prevent AI agents from understanding image content. See https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html for WCAG guidelines on non-text content.',
    why: altWhy,
    code_example: passed
      ? null
      : `<!-- Descriptive alt text for meaningful images -->
<img src="chart.png" alt="Revenue growth chart showing 40% increase in Q4 2025">

<!-- Empty alt for purely decorative images -->
<img src="divider.svg" alt="">`,
    references: altReferences,
  };
};

// `^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{1,8})*$`: each group starts with `-`, so the match is linear.
const bcp47 = new RegExp(`^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{1,8})*${endAnchor}`);

export interface LanguageInputs {
  /** The quoted `lang` value of the first `<html` open tag that has one. */
  readonly lang: string | undefined;
}

/** The `lang` value of the parsed `html` element, also without quotes. An empty value is no language. */
const documentLang = (page: SemanticsPage): string | undefined => {
  const root = Arr.findFirst(page.tree.elements, (info) => info.tag === "html");
  const lang = root._tag === "Some" ? getAttribute(root.value.element, "lang") : undefined;
  return lang === "" ? undefined : lang;
};

export const measureLanguage = (page: SemanticsPage): LanguageInputs => ({
  lang: page.reading === "document" ? documentLang(page) : htmlLangValue(page.markup),
});

export type LanguageOutcome = keyof typeof rules.language.outcomes;

export const decideLanguage = (inputs: LanguageInputs): LanguageOutcome => {
  if (inputs.lang === undefined) {
    return "missing";
  }
  return bcp47.test(inputs.lang) ? "valid" : "invalid";
};

const langWhy =
  "The lang attribute tells AI agents what language your content is in, enabling correct text processing, translation, and language-specific understanding.";
const langReferences = [
  {
    title: "MDN lang attribute",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTML/Global_attributes/lang",
  },
  {
    title: "W3C Declaring language in HTML",
    url: "https://www.w3.org/International/questions/qa-html-language-declarations",
  },
];
const langCodeExample = `<html lang="en">
<!-- or for regional variants: -->
<html lang="en-US">
<html lang="nl-NL">`;

/** 3.6 Language attribute. */
export const checkLanguageAttribute = (page: SemanticsPage): Checkpoint => {
  const inputs = measureLanguage(page);
  const outcome = decideLanguage(inputs);
  const { status, score } = rules.language.outcomes[outcome];
  const common = {
    id: "3.6",
    name: "Language attribute",
    status,
    score,
    max_score: rules.language.maxScore,
    why: langWhy,
    references: langReferences,
  };
  // The page sets the value, so the output holds it with the size limit. The decision reads it in full.
  const lang = limitText(inputs.lang ?? "", "name");
  switch (outcome) {
    case "missing":
      return {
        ...common,
        reason_code: "lang_attribute_missing",
        observed: {},
        details: "No lang attribute found on <html> tag.",
        recommendation:
          'Add a lang attribute to your <html> tag (e.g. <html lang="en">). This helps AI agents determine the content language. See https://developer.mozilla.org/en-US/docs/Web/HTML/Global_attributes/lang for the lang attribute documentation.',
        code_example: langCodeExample,
      };
    case "valid":
      return {
        ...common,
        details: 'Valid language attribute found: lang="%{lang}".',
        details_bindings: { lang },
        recommendation: null,
        code_example: null,
      };
    case "invalid":
      return {
        ...common,
        reason_code: "lang_attribute_invalid",
        observed: { lang },
        details: 'Language attribute found (lang="%{lang}") but value is not a valid BCP 47 code.',
        details_bindings: { lang },
        recommendation:
          'Use a valid BCP 47 language code (e.g. "en", "nl", "en-US"). See https://developer.mozilla.org/en-US/docs/Web/HTML/Global_attributes/lang for the lang attribute documentation.',
        code_example: langCodeExample,
      };
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

export interface TitleInputs {
  /** The trimmed raw content of the first `<title[^>]*>(.*?)<\/title>` block. */
  readonly title: string | undefined;
  /** The title that the decision reads. The `document` rule reads it from the parsed page. */
  readonly text: string;
  /** Grapheme clusters of `text`. */
  readonly length: number;
}

/** The text of a `title`, with each run of white space as one space, as `document.title` gives it. */
const collapsed = (value: string): string => trim(Str.replace(value, whitespaceRun, " "));
const whitespaceRun = new RegExp(`${asciiSpace}+`, "g");

/** The first `title` element of the document. A `title` in an SVG names a drawing. */
const documentTitle = (page: SemanticsPage): ElementInfo | undefined =>
  Option.getOrUndefined(
    Arr.findFirst(
      page.tree.elements,
      (info) => info.tag === "title" && info.container === undefined,
    ),
  );

/** At most this number of `title` blocks are compared with the title of the document. */
const maxTitleBlocks = 20;

/**
 * The title of the parsed document. `title` keeps the source text, because the
 * report decodes it. A block in a comment or a script has another text.
 */
const readDocumentTitle = (page: SemanticsPage): TitleInputs => {
  const element = documentTitle(page);
  if (element === undefined) {
    return { title: undefined, text: "", length: 0 };
  }
  const text = collapsed(
    Arr.join(
      Arr.filter(element.element.children, (child) => typeof child === "string"),
      "",
    ),
  );
  const source = Arr.findFirst(
    Arr.map(Arr.take(elementBlocks(page.html, "title"), maxTitleBlocks), (block) =>
      trim(Str.slice(page.html, block.contentStart, block.contentEnd)),
    ),
    (raw) => collapsed(titleText(raw)) === text,
  );
  return {
    title: Option.getOrElse(source, () => Str.replace(text, /&/g, "&amp;")),
    text,
    length: length(text),
  };
};

export const measureTitle = (page: SemanticsPage): TitleInputs => {
  if (page.reading === "document") {
    return readDocumentTitle(page);
  }
  const [block] = elementBlocks(page.html, "title");
  const title =
    block === undefined
      ? undefined
      : trim(Str.slice(page.html, block.contentStart, block.contentEnd));
  const text = title ?? "";
  return { title, text, length: length(text) };
};

export type TitleOutcome = keyof typeof rules.title.outcomes;

const isGenericTitle = (title: string): boolean =>
  Arr.contains(rules.title.genericTitles, downcase(title));

export const decideTitle = (inputs: TitleInputs): TitleOutcome => {
  if (inputs.title === undefined) {
    return "missing";
  }
  if (inputs.length === 0) {
    return "empty";
  }
  if (isGenericTitle(inputs.text)) {
    return "generic";
  }
  if (inputs.length < rules.title.minLength) {
    return "tooShort";
  }
  return inputs.length > rules.title.maxLength ? "tooLong" : "descriptive";
};

/** `title_reason_code/2`: the code follows the length and the generic test, as in Elixir. */
const titleReason = (inputs: TitleInputs): string => {
  if (inputs.length === 0) {
    return "document_title_empty";
  }
  if (isGenericTitle(inputs.text)) {
    return "document_title_generic";
  }
  return inputs.length < rules.title.minLength
    ? "document_title_too_short"
    : "document_title_too_long";
};

const titleDetails = (
  outcome: Exclude<TitleOutcome, "missing">,
  title: string,
  titleLength: string,
): Pick<Checkpoint, "details" | "details_bindings"> => {
  switch (outcome) {
    case "empty":
      return { details: "Empty <title> element found.", details_bindings: null };
    case "generic":
      return {
        details: 'Generic page title found: "%{title}". Use a specific, descriptive title.',
        details_bindings: { title },
      };
    case "tooShort":
      return {
        details: 'Page title is very short (%{length} chars): "%{title}".',
        details_bindings: { title, length: titleLength },
      };
    case "tooLong":
      return {
        details:
          "Page title is descriptive but may be truncated in AI citations (%{length} chars).",
        details_bindings: { length: titleLength },
      };
    case "descriptive":
      return {
        details: 'Descriptive page title found: "%{title}" (%{length} chars).',
        details_bindings: { title, length: titleLength },
      };
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

const titleWhy =
  "AI agents use the <title> element as the primary label when citing, indexing, or summarizing a page. A missing, empty, or generic title makes your page unidentifiable in AI-generated responses and search results.";
const titleReferences = [
  {
    title: "MDN title element",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTML/Element/title",
  },
  {
    title: "WCAG Page Titled",
    url: "https://www.w3.org/WAI/WCAG22/Understanding/page-titled.html",
  },
];

/** 3.12 Document title. */
export const checkDocumentTitle = (page: SemanticsPage): Checkpoint => {
  const inputs = measureTitle(page);
  const outcome = decideTitle(inputs);
  const { status, score } = rules.title.outcomes[outcome];
  if (outcome === "missing" || inputs.title === undefined) {
    return {
      id: "3.12",
      name: "Document title",
      status,
      score,
      max_score: rules.title.maxScore,
      reason_code: "document_title_missing",
      observed: {},
      details: "No <title> element found in the document.",
      recommendation:
        "Add a <title> element inside <head> with a descriptive, unique title. AI agents use this as the primary page identifier. See https://developer.mozilla.org/en-US/docs/Web/HTML/Element/title for documentation.",
      why: titleWhy,
      code_example: `<head>
  <title>AI Agent Readiness Scanner - IsAgentReady.com</title>
</head>`,
      references: titleReferences,
    };
  }
  const passed = status === "pass";
  // The page sets the title, so the output holds it with the size limit. The decision reads it in full.
  const title = limitText(inputs.title, "description");
  return {
    id: "3.12",
    name: "Document title",
    status,
    score,
    max_score: rules.title.maxScore,
    reason_code: reasonCode(status, titleReason(inputs)),
    observed: { title, length: inputs.length },
    ...titleDetails(outcome, title, String(inputs.length)),
    recommendation: passed
      ? null
      : "Write a unique, descriptive <title> that clearly identifies the page content (10-70 characters). AI agents use the title as the primary label when citing your page. See https://developer.mozilla.org/en-US/docs/Web/HTML/Element/title for documentation.",
    why: titleWhy,
    code_example: passed
      ? null
      : `<!-- Bad: generic or missing title -->
<title>Home</title>
<title>Untitled</title>

<!-- Good: descriptive, unique title -->
<title>AI Agent Readiness Scanner - IsAgentReady.com</title>
<title>How ChatGPT Selects Sources to Cite | Blog</title>`,
    references: titleReferences,
  };
};
