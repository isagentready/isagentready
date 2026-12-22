/**
 * Checkpoints 1.7 (content negotiation), 1.11 (AGENTS.md) and 1.12 (agent
 * content contracts) of `DiscoveryChecker`.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import type { ScanTarget } from "../../checker.ts";
import { type Checkpoint, reasonCode } from "../../checkpoint.ts";
import { byteSize, downcase, round, trim } from "../../elixir.ts";
import type { Fetcher, Headers, MarkdownResult, TextResult } from "../../fetcher.ts";
import { isHtmlDocument } from "../../helpers.ts";
import { authenticResource } from "../../response-authenticity.ts";
import { detectWaf } from "../../waf.ts";
import { type Fetched, guardedText, markdown, plainText } from "./fetch.ts";
import { type ResourceLink, resolveResourceLink, resourceLinks } from "./resource-links.ts";
import { hasGraphemes, mediaType } from "./text.ts";
import { discoveryPoints } from "./points.ts";

const textOrMarkdown = (contentType: string): boolean => {
  const lowered = downcase(contentType);
  return Str.includes(lowered, "text/plain") || Str.includes(lowered, "text/markdown");
};

/** `unchallenged_resource?/1`: the response is not a bot challenge. */
export const unchallenged = (response: TextResult): boolean =>
  !detectWaf({ status: response.status, body: response.body, headers: response.headers }).detected;

// ── 1.7 Content negotiation ───────────────────────────────────────────────

const negotiationWhy =
  "AI agents fetch pages programmatically and benefit from machine-readable formats. Serving Markdown via Accept: text/markdown allows agents to consume structured content without HTML parsing overhead, saving up to 80% of tokens while preserving headings, links, and emphasis.";
const negotiationRefs = [
  {
    title: "HTTP Content Negotiation - MDN",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Content_negotiation",
  },
  {
    title: "RFC 9110 - HTTP Semantics: Content Negotiation",
    url: "https://www.rfc-editor.org/rfc/rfc9110#name-content-negotiation",
  },
  {
    title: "Cloudflare: Introducing Markdown for Agents",
    url: "https://blog.cloudflare.com/markdown-for-agents/",
  },
];
const serveMarkdown =
  "Serve Markdown when AI agents request it via `Accept: text/markdown`. Add a `Vary: Accept` header so CDN caches serve format-appropriate responses.";

const negotiationCodeExample = (exampleUrl: string): string => `# Express.js middleware
app.get('*', (req, res, next) => {
  if (req.accepts('text/markdown')) {
    res.set('Content-Type', 'text/markdown')
    res.set('Vary', 'Accept')
    return res.sendFile(markdownPath(req.path))
  }
  next()
})

# Phoenix / Plug
case get_req_header(conn, "accept") do
  [accept | _] when accept =~ "text/markdown" ->
    conn
    |> put_resp_content_type("text/markdown")
    |> put_resp_header("vary", "Accept")
    |> send_resp(200, markdown_for(conn.request_path))
    |> halt()
  _ -> conn
end

# Test: curl -H "Accept: text/markdown" ${exampleUrl}`;

// The Elixir patterns use the `m` flag without `u`: a line starts after LF only,
// and `\S` is any character except ASCII white space.
const headingLine = /(?:^|(?<=\n))#{1,6} [^\t\n\v\f\r ]/;
const boldStart = /\*\*[^\t\n\v\f\r ]/;
const linkLine = /(?:^|(?<=\n))\[[^\n]+\]\(https?:\/\//;
const listLine = /(?:^|(?<=\n))[-*] [^\t\n\v\f\r ]/;

const isMarkdownContentType = (contentType: string): boolean =>
  Str.includes(downcase(contentType), "text/markdown");

/** `markdown_body?/1`: at least 50 bytes with a Markdown construct. */
const isMarkdownBody = (body: string): boolean =>
  byteSize(body) >= 50 &&
  (headingLine.test(body) || boldStart.test(body) || linkLine.test(body) || listLine.test(body));

/** `markdown_quality_content?/1`: more than 200 bytes with a heading line. */
const hasQualityMarkdown = (body: string): boolean =>
  byteSize(body) > 200 && headingLine.test(body);

const varyIncludesAccept = (vary: string): boolean =>
  Arr.some(Str.split(downcase(vary), ","), (value) => trim(value) === "accept");

const negotiationBase = {
  id: "1.7",
  name: "Content negotiation (text/markdown)",
  max_score: discoveryPoints["1.7"].max,
  why: negotiationWhy,
  references: negotiationRefs,
};

/** `evaluate_content_negotiation/4`. */
const evaluateNegotiation = (response: MarkdownResult, exampleUrl: string): Checkpoint => {
  const { content_type: contentType, body, vary } = response;
  const servesMarkdown = isMarkdownContentType(contentType);
  const hasVary = varyIncludesAccept(vary);
  const hasQuality = hasQualityMarkdown(body);
  if (isHtmlDocument(body)) {
    return {
      ...negotiationBase,
      status: "fail",
      score: 0,
      reason_code: "markdown_response_is_html",
      observed: { content_type: contentType },
      details: "The Markdown request returned an HTML document (content-type: %{content_type}).",
      details_bindings: { content_type: contentType },
      recommendation: "Return real Markdown content or advertise a working Markdown mirror.",
      code_example: null,
    };
  }
  if (servesMarkdown && hasVary && hasQuality) {
    return {
      ...negotiationBase,
      status: "pass",
      score: discoveryPoints["1.7"].max,
      details:
        "Server serves text/markdown with Vary: Accept header and quality content. AI agents can negotiate optimal format.",
      recommendation: null,
      code_example: null,
    };
  }
  if (servesMarkdown) {
    const missing = Arr.join(
      [
        ...(hasVary ? [] : ["Vary: Accept header"]),
        ...(hasQuality ? [] : ["quality markdown content (>200 chars with headings)"]),
      ],
      " and ",
    );
    return {
      ...negotiationBase,
      status: "partial",
      score: discoveryPoints["1.7"].partial,
      reason_code: "markdown_negotiation_incomplete",
      observed: { missing },
      details: "Server returns text/markdown content type but is missing %{missing}.",
      details_bindings: { missing },
      recommendation:
        "Add a `Vary: Accept` response header so CDNs and caches serve the correct format per client. Ensure markdown responses contain headings and substantive content.",
      code_example: null,
    };
  }
  if (isMarkdownBody(body)) {
    return {
      ...negotiationBase,
      status: "partial",
      score: discoveryPoints["1.7"].wrongType,
      reason_code: "markdown_wrong_content_type",
      observed: { content_type: contentType },
      details:
        "Server returns markdown-formatted content but with content-type: %{content_type}. Serve with Content-Type: text/markdown for full compliance.",
      details_bindings: { content_type: contentType },
      recommendation:
        "Change your server response Content-Type header to `text/markdown` when serving markdown content via content negotiation.",
      code_example: negotiationCodeExample(exampleUrl),
    };
  }
  return {
    ...negotiationBase,
    status: "fail",
    score: 0,
    reason_code: "markdown_negotiation_missing",
    observed: { content_type: contentType },
    details:
      "Server returned HTML (content-type: %{content_type}) when Accept: text/markdown was requested. No content negotiation support detected.",
    details_bindings: { content_type: contentType },
    recommendation: serveMarkdown,
    code_example: negotiationCodeExample(exampleUrl),
  };
};

/** `check_negotiated_markdown/3`: the page fetched with `Accept: text/markdown`. */
const checkNegotiatedMarkdown = (
  url: string,
  exampleUrl: string,
): Effect.Effect<Checkpoint, never, Fetcher> =>
  Effect.map(markdown(url), (result): Checkpoint => {
    if (!result.ok) {
      return {
        ...negotiationBase,
        status: "fail",
        score: 0,
        reason_code: "markdown_negotiation_fetch_failed",
        observed: {},
        details: "Failed to fetch page with Accept: text/markdown header.",
        recommendation: serveMarkdown,
        code_example: negotiationCodeExample(exampleUrl),
      };
    }
    const status = result.value.status;
    if (Number.isInteger(status) && status >= 200 && status <= 299) {
      return evaluateNegotiation(result.value, exampleUrl);
    }
    return {
      ...negotiationBase,
      status: "fail",
      score: 0,
      reason_code: "markdown_negotiation_http_error",
      observed: { http_status: status },
      details: "Server returned HTTP %{status} for Accept: text/markdown request.",
      details_bindings: { status: String(status) },
      recommendation: serveMarkdown,
      code_example: negotiationCodeExample(exampleUrl),
    };
  });

const maxMarkdownMirrors = 2;

/**
 * A linked target answers with an authentic, unchallenged, same-origin
 * resource that `accept` approves.
 */
export const verifiedTarget = (
  url: string,
  html: string,
  target: string,
  accept: (response: TextResult) => boolean,
): Effect.Effect<boolean, never, Fetcher> =>
  Effect.map(
    guardedText(target),
    (result) =>
      result.ok &&
      authenticResource(url, target, html, result.value) &&
      unchallenged(result.value) &&
      accept(result.value),
  );

/** A linked mirror is a verified Markdown resource with quality content. */
const isMarkdownMirror = (response: TextResult): boolean =>
  isMarkdownContentType(response.content_type) &&
  hasQualityMarkdown(response.body) &&
  !isHtmlDocument(response.body);

/**
 * `check_content_negotiation/5`: checkpoint 1.7. A linked mirror wins over
 * negotiation. `exampleUrl` is the URL argument of the example command.
 */
export const checkContentNegotiation = (
  url: string,
  html: string,
  headers: Headers,
  exampleUrl: string,
  target: ScanTarget = "site",
): Effect.Effect<Checkpoint, never, Fetcher> =>
  Effect.gen(function* () {
    const targets = Arr.dedupe(
      Arr.flatMap(
        Arr.filter(
          resourceLinks(html, headers, target === "page" ? url : undefined),
          (link) =>
            Arr.contains(link.rels, "alternate") &&
            mediaType(link.params.get("type") ?? "") === "text/markdown",
        ),
        (link: ResourceLink) => {
          const resolved = resolveResourceLink(url, link);
          return resolved === undefined ? [] : [resolved];
        },
      ),
    ).slice(0, maxMarkdownMirrors);
    for (const mirror of targets) {
      if (yield* verifiedTarget(url, html, mirror, isMarkdownMirror)) {
        return {
          ...negotiationBase,
          status: "pass",
          score: discoveryPoints["1.7"].max,
          observed: { markdown_source: "linked_mirror", url: mirror },
          details: "The page advertises a verified same-origin Markdown mirror at %{url}.",
          details_bindings: { url: mirror },
          recommendation: null,
          code_example: null,
        };
      }
    }
    return yield* checkNegotiatedMarkdown(url, exampleUrl);
  });

// ── 1.11 AGENTS.md ────────────────────────────────────────────────────────

const agentsWhy =
  "AGENTS.md is an emerging root-level guide that tells AI agents what your site offers and how to interact with it: endpoints, tools, auth, and etiquette. Agents increasingly probe /AGENTS.md as part of their discovery sequence, alongside llms.txt and the /.well-known manifests.";
const agentsRefs = [{ title: "AGENTS.md convention", url: "https://agents.md/" }];

const agentsCodeExample = (domain: string): string => `# /AGENTS.md
# ${domain}: Agent Guide

This site welcomes AI agents. No authentication is required for read access.

## How to connect
- MCP: https://${domain}/mcp
- JSON API (OpenAPI): https://${domain}/openapi.json

## Etiquette
- Identify your agent with a descriptive User-Agent.`;

/** A 200 text or Markdown file that starts with `#` and has at least `minimum` graphemes. */
const validMarkdownFile = (result: Fetched<TextResult>, minimum: number): boolean => {
  if (!result.ok || result.value.status !== 200) {
    return false;
  }
  const trimmed = trim(result.value.body);
  return (
    textOrMarkdown(result.value.content_type) &&
    Str.startsWith(trimmed, "#") &&
    hasGraphemes(trimmed, minimum)
  );
};

/** `check_agents_md/3`: checkpoint 1.11. */
export const checkAgentsMd = (
  baseUrl: string,
  domain: string,
): Effect.Effect<Checkpoint, never, Fetcher> =>
  Effect.map(plainText(`${baseUrl}/AGENTS.md`), (result): Checkpoint => {
    const url = `${baseUrl}/AGENTS.md`;
    const base = {
      id: "1.11",
      name: "AGENTS.md agent guide",
      max_score: discoveryPoints["1.11"].max,
      why: agentsWhy,
      references: agentsRefs,
    };
    return validMarkdownFile(result, 50)
      ? {
          ...base,
          status: "pass",
          score: discoveryPoints["1.11"].max,
          details: "Valid AGENTS.md found at %{url}.",
          details_bindings: { url },
          recommendation: null,
          code_example: null,
        }
      : {
          ...base,
          status: "fail",
          score: 0,
          reason_code: "agents_md_missing",
          observed: { url },
          details: "No valid AGENTS.md found at /AGENTS.md.",
          recommendation:
            "Add an /AGENTS.md guide describing what your site offers agents and how to connect (MCP, API, tools, auth).",
          code_example: agentsCodeExample(domain),
        };
  });

// ── 1.12 Agent content contracts ──────────────────────────────────────────

const contractsWhy =
  "Agents need concise, stable contracts for high-friction product questions before they can act safely. auth.md explains authentication flows and token handling. pricing.md explains plan and billing constraints without forcing agents to scrape marketing pages.";
const contractsRefs = [
  { title: "llms.txt proposal", url: "https://llmstxt.org/" },
  { title: "AGENTS.md convention", url: "https://agents.md/" },
];
const contractsCodeExample = `# /auth.md
# Authentication for agents

Use OAuth 2.0 authorization code with PKCE. Request the minimum scopes needed for the task.

# /pricing.md
# Pricing for agents

Public read operations are free. Paid actions require an authenticated account and user confirmation.`;

// The Elixir patterns have no `u` flag: `\s` is ASCII white space. Each
// alternative has a fixed shape, so a match attempt reads a bounded span.
const ws = "[\\t\\n\\v\\f\\r ]";
const passwordField = new RegExp(`type${ws}*=${ws}*["']password["']`);
const authWords = new RegExp(
  `(?:^|[\\t\\n\\v\\f\\r "'/>_-])(?:login|sign${ws}+in|signin|oauth|api${ws}+key)(?:$|[\\t\\n\\v\\f\\r "'/<._-])`,
);
const pricingWords = new RegExp(
  `(?:^|[\\t\\n\\v\\f\\r "'/>_-])(?:pricing|plans|billing|subscription|checkout|payment)(?:$|[\\t\\n\\v\\f\\r "'/<._-])`,
);
const amountWithCode = new RegExp(`[0-9]${ws}?(?:usd|eur|gbp)\\b`);

/**
 * One byte of the class `[$€£]` without the `u` flag. PCRE then reads the
 * class as the bytes `$`, E2, 82, AC, C2 and A3. Only the last UTF-8 byte of
 * a character can stand before an ASCII digit, so a character matches when
 * it is `$` or a multibyte character whose last byte is 82, A3 or AC. This
 * reproduces the Elixir result, for example `ã 5` counts as a price.
 */
const currencyByte = (codePoint: number | undefined): boolean =>
  codePoint !== undefined &&
  (codePoint === 0x24 ||
    (codePoint >= 0x80 &&
      ((codePoint & 0x3f) === 0x02 || (codePoint & 0x3f) === 0x23 || (codePoint & 0x3f) === 0x2c)));

const codePoint = (character: string): number | undefined =>
  Option.getOrUndefined(Str.codePointAt(character, 0));

/**
 * Matches `$` or a non-ASCII code point (or lone surrogate), an optional ASCII
 * whitespace byte, and an ASCII digit. The trailing bytes are disjoint from the
 * leading class, so matches never overlap.
 */
const candidateBeforeDigit = /(?:\$|[\u0080-\u{10ffff}])[\t\n\v\f\r ]?[0-9]/gu;

/** `[$€£]\s?\d` in byte mode, scanning only candidate sites before an ASCII digit. */
const symbolBeforeDigit = (text: string): boolean => {
  candidateBeforeDigit.lastIndex = 0;
  for (
    let match = candidateBeforeDigit.exec(text);
    match !== null;
    match = candidateBeforeDigit.exec(text)
  ) {
    if (currencyByte(codePoint(match[0]))) {
      return true;
    }
  }
  return false;
};

const authSignals = (lower: string): boolean => passwordField.test(lower) || authWords.test(lower);

const pricingSignals = (lower: string): boolean =>
  pricingWords.test(lower) || symbolBeforeDigit(lower) || amountWithCode.test(lower);

type Contract = "auth" | "pricing";

const filename = (contract: Contract): string => `${contract}.md`;

/** `check_agent_content_contracts/3`: checkpoint 1.12. */
export const checkContentContracts = (
  baseUrl: string,
  html: string,
): Effect.Effect<Checkpoint, never, Fetcher> =>
  Effect.gen(function* () {
    const lower = downcase(html);
    // `maybe_add_contract/3` prepends, so pricing comes before auth.
    const applicable: ReadonlyArray<Contract> = [
      ...(pricingSignals(lower) ? ["pricing" as const] : []),
      ...(authSignals(lower) ? ["auth" as const] : []),
    ];
    if (applicable.length === 0) {
      return {
        id: "1.12",
        name: "Agent content contracts",
        status: "skip",
        score: 0,
        max_score: 0,
        details:
          "No auth or pricing signals detected, so dedicated agent content contracts are not required.",
        recommendation: null,
        why: null,
        code_example: null,
        references: null,
      };
    }
    const results = yield* Effect.forEach(applicable, (contract) =>
      plainText(`${baseUrl}/${filename(contract)}`),
    );
    const passed = Arr.filter(applicable, (_contract, index) => {
      const result = results[index];
      return result !== undefined && validMarkdownFile(result, 80);
    });
    const maxScore = discoveryPoints["1.12"].max;
    const score = round((passed.length / applicable.length) * maxScore);
    const status = score === maxScore ? "pass" : score > 0 ? "partial" : "fail";
    const missing = Arr.filter(applicable, (contract) => !Arr.contains(passed, contract));
    const missingFiles = Arr.map(missing, filename);
    return {
      id: "1.12",
      name: "Agent content contracts",
      status,
      score,
      max_score: discoveryPoints["1.12"].max,
      reason_code: reasonCode(status, "content_contracts_missing"),
      observed: { missing: missingFiles },
      ...(missing.length === 0
        ? {
            details: "Found required agent content contract(s): %{contracts}.",
            details_bindings: { contracts: Arr.join(Arr.map(passed, filename), ", ") },
          }
        : {
            details: "Missing required agent content contract(s): %{missing}. Found: %{found}.",
            details_bindings: {
              missing: Arr.join(missingFiles, ", "),
              found: passed.length === 0 ? "none" : Arr.join(Arr.map(passed, filename), ", "),
            },
          }),
      recommendation:
        missing.length === 0
          ? null
          : `Add ${Arr.join(missingFiles, " and ")} at the site root with concise markdown that explains auth, pricing, limits, and support paths for agents.`,
      why: contractsWhy,
      code_example: contractsCodeExample,
      references: contractsRefs,
    };
  });
