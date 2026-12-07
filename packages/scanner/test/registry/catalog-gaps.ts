/**
 * Message identifiers that the checkers emit and that the scanner catalog of
 * `packages/i18n` does not hold. The Elixir checkers emit the same texts, and
 * `priv/gettext/scanner.pot` does not hold them either, so the Elixir scanner
 * also shows them in English for each locale. This is a gap in the Elixir
 * catalog: the conversion of the Gettext catalogs to `packages/i18n` adds
 * them when the Gettext catalogs get them.
 *
 * The registry tests accept these texts and fail on any other text that is
 * not a msgid. A search of `lib/isagentready/scanning` found each text.
 */
export const catalogGaps: ReadonlySet<string> = new Set([
  "%{labeled}/%{total} form inputs have associated labels (%{missing} missing).",
  "A heading level is skipped in the document order (for example, <h1> followed by <h3>).",
  'Associate labels with all form inputs using <label for="id">, wrapping <label> elements, or aria-label/aria-labelledby attributes. AI agents rely on label associations to understand form field purposes. See https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions.html for WCAG guidelines.',
  'Expose dynamic widget state with aria-expanded, aria-selected, aria-checked, aria-current, aria-pressed, aria-controls, and aria-live or role="status" for async updates.',
  "No meaningful semantic regions found. Empty landmark tags do not describe usable content.",
  "No native or explicit landmark regions found.",
  "Page title is descriptive but may be truncated in AI citations (%{length} chars).",
  "Use a meaningful <main> region with a clear heading structure. Add other semantic regions only when they describe actual page content. See https://developer.mozilla.org/en-US/docs/Glossary/Semantics#semantics_in_html for semantic HTML documentation.",
  "Use sequential heading levels without downward skips (h1 -> h2 -> h3, not h1 -> h3), and give every heading meaningful text. Multiple meaningful h1 elements can represent independent sections. See https://developer.mozilla.org/en-US/docs/Web/HTML/Element/Heading_Elements for heading element documentation.",
  "Write a unique, descriptive <title> that clearly identifies the page content (10-70 characters). AI agents use the title as the primary label when citing your page. See https://developer.mozilla.org/en-US/docs/Web/HTML/Element/title for documentation.",
  "Observed RateLimit fields are malformed and cannot guide an agent.",
  "Return standards-valid RateLimit-Policy and RateLimit fields on responses where quota guidance is useful, such as near exhaustion. Use Retry-After on 429 responses and optionally retain legacy fields for older clients.",
  "Add stable operationId values, concise descriptions, typed request/response schemas, and reusable typed error models so agents can call the API without guessing.",
  "Agent Payments Protocol (AP2) declares payment capability via the A2A Agent Card. The canonical encoding is an entry in the `extensions` array whose `uri` references AP2; agents inspect this array to know your service can transact.",
  "Found current WebMCP declarative tool annotations (toolname/tooldescription attributes on form elements).",
  "Found required agent content contract(s): %{contracts}.",
  "GET %{url} returned HTTP %{http_status}; reason: %{reason}.",
  "No ACP discovery document found at /.well-known/acp.json.",
  "No UCP profile found at /.well-known/ucp.",
  "No response-header or robots.txt evidence was available for Content-Usage.",
  "OAuth Protected Resource Metadata (RFC 9728) tells agents which authorization servers issue tokens for your APIs. Cloudflare's isitagentready.com checks this as part of Level 5 readiness.",
  "OAuth/OIDC discovery (RFC 8414, OpenID Connect Discovery 1.0) lets agents authenticate with your APIs without out-of-band setup. Cloudflare's isitagentready.com requires this for Level 4-5 readiness.",
  "Publish a SEP-1649 style server card with serverInfo.name/version, transport.type, transport.endpoint, capabilities, auth metadata, and a short description or usage instructions.",
  "Publish a valid ISO 8601 dateModified or datePublished value for this editorial page.",
  "Publish developer documentation at a conventional path (/developers or /docs) covering authentication, endpoints, rate limits and example requests, and link it from the home page navigation or footer.",
  "Remove sensitive data, align names with descriptions, add explicit readOnlyHint and untrustedContentHint values to imperative tools, use an AbortSignal for registration lifecycle, and keep tool exposure on trustworthy origins.",
  "Return structured JSON error responses for every API path, including unknown ones: HTTP 404 with an application/problem+json (RFC 9457) or application/json body carrying type, title, status and detail. Agents cannot parse HTML error pages.",
  "The Merchant Payments Protocol (MPP) extends OpenAPI with x-payment-info on individual operations so agents know which calls are paid and how to settle them.",
  "The home page does not link to developer documentation (/docs, /developers or /api).",
  "The x402 protocol uses HTTP 402 Payment Required responses so agents can negotiate micropayments before consuming a paid API. A commerce site that supports x402 lets agents transact without manual checkout.",
  "This editorial page has no valid modification or publication date.",
  "Use a unique 1 to 128 character WebMCP toolname, add a descriptive tooldescription, give every field a name and label, and add toolparamdescription to inputs.",
  "Fetching robots.txt was inconclusive: %{reason}.",
  "robots.txt is unavailable, so RFC 9309 permits crawlers by default.",
]);

/**
 * `SecurityChecker` builds two recommendations from the names of the
 * missing metadata keys. The names come from a fixed list of the checker, not
 * from the site. The text is not a msgid in Elixir either.
 */
export const isCatalogGapPattern = (text: string): boolean =>
  /^Add the missing keys \([a-z_]+(?:, [a-z_]+)*\) to your (?:discovery document|protected resource metadata)\.$/.test(
    text,
  );
