# Methodology 2027-01: decisions and implementation

Status: implementation of the approved proposal ([methodology-proposal.md](methodology-proposal.md), approved on 2026-12-02 with option A for D1 to D5). New scans in production use this version. The tool `methodology-review` and the reports `shadow-period.md` and the cutover runbook are private records. They are not in this repository.

Labels: **P** the proposal decides. **O** my decision, where the proposal is silent; the evidence follows in one line. **M** measured. **I** inferred.

## 1. Decision list

### 1.1 Rules for every checkpoint of the version

These rules apply to every checkpoint of `2027-01`. They come from the arithmetic rules of the proposal and from the rules of thumb of the brief.

| # | Rule | Source |
| --- | --- | --- |
| R1 | The version holds the points of each checkpoint. A checker reports a status and a share from 0 to 1 (its score over its maximum). The scoring multiplies the share by the points of the version. | P (rule 6) |
| R2 | A share outside 0 to 1, a score above the maximum, a negative maximum or an unknown status is a contract error. The evidence category becomes unavailable, and the scan is incomplete. | P (rule 7) |
| R3 | Each percentage (headline, category, bonus adoption, profile) uses one rounding rule: exact rational arithmetic, round half up, and 99 when the exact value is below 100. Points and weights are integers. | P (rules 4, 5) |
| R4 | A timeout of our own probe gives `skip` with `not_measured_timeout`. Transient failures (408, 429, or 5xx) give `skip` with `not_measured_unstable_response` on the checkpoints whose rule specifies it (1.2, 1.3, 1.13, 5.7). Refused connections stay an answer of the site. The report shows a `not_measured_*` skip as "not measured". It is never a fail. | P (4.20, 1.3), O for every other probe. Evidence: 17 recorded 1.3 results and 77 of 94 agent protocol parity differences are timeouts (PR 155, PR 150). |
| R5 | A not-measured headline checkpoint leaves the denominator. In a category that always applies (Access and discovery, Readable content), not-measured checkpoints that hold more than 25 percent of the points (applicable points plus not-measured points) make the category `unavailable` with reason `not_measured`, and the scan is `incomplete`. A conditional category (Interaction, Agent interfaces) has no limit: when all of its points are not measured, it is `unavailable` and its weight leaves the sum, but the scan keeps its score. | O. Evidence: one not-measured 10-point checkpoint of Access and discovery is 15 percent (the category keeps its score); two are 31 percent (no grade). A timeout of the one MCP probe of a site must not remove the score of the whole site (review finding 4). |
| R6 | Each version declares its expected checkpoint set per evidence category. A missing, duplicate or foreign checkpoint is a contract error (R2). Older versions keep their own rule. | P (rule 8) |
| R7 | A category without an applicable checkpoint has the state `not_applicable`: no percentage, no grade, no weight. A scan without a headline (not measurable or incomplete) has no grade and no percentage in any category, also not in the v1 and v3 views. A status that contradicts the share (`fail` with the full share, `pass` with share 0) is a contract error (R2). | P (rule 3), O for the contradiction. |
| R8 | Reason codes come from closed lists. Site text never becomes a reason code. | P (4.20), brief |
| R9 | Every new or changed text scan reads code points, not UTF-16 units or bytes (`u` flag, `Intl.Segmenter` where a grapheme count matters). | brief |
| R10 | A score impact (action impact) is `null` when the headline is unavailable. | P (rule 14) |
| R11 | Missing-evidence diagnostics sort by the category order of the version, then by checkpoint id. | P (rule 13) |
| R12 | A detected surface comes from an advertisement, not from a pass. A broken advertised interface fails inside Agent interfaces. | P (rule 2) |
| R13 | A rule that the proposal keeps ("same rule") stays as the checker of `2026-10-30` has it, also when a methodology note calls it weak. The weak rules of that kind are listed in section 1.10 as candidates for the next version. | P |

### 1.2 Access gate

| Id | Stable id | Fate | Rule | Source |
| --- | --- | --- | --- | --- |
| 1.8 | `ia.bot-accessibility` | changed, gate | A fail makes the scan `not_measurable`: no score, no grade, no rank. The outcome reason is `access_challenge` (a bot challenge), `access_blocked` (401 or 403) or `access_error` (another 4xx or 5xx, no page, or a page before the site). A homepage that redirects to a page of another site fails with the reason code `homepage_interstitial` when all of these hold: its URL is a login or a consent step, and a return parameter of its URL (for example `callbackUrl` or `next`) leads to the scanned host. The URL is a step in two cases. The complete path is a step name, apart from a language, a version or a name such as `accounts` (for example `/login`, `/en/consent` or `/accounts/login`, and not `/guides/login` or `/informed-consent`). Or a part of the subdomain is a step name, and the path has at most one more part (for example `sso.`). Two hosts with the same last two labels count as one site. Examples are a consent wall and the login of a host. A redirect to a new domain without such a return address passes. After such a fail, robots.txt and the probes still belong to the scanned host. A page fetch that fails with a recoverable error (status 0) is now a fail with `access_error` and the reason code `page_unreachable`; before, it passed with "Page is accessible to bots". The scanner fetches the homepage one more time after 2 seconds before it concludes a fail; the second answer counts only when it passes the gate, so a failed retry never changes the reason of the first answer. A gate checkpoint with `skip` or without a measured status gives `incomplete` (`contract_violation`), never a score. | P (D1, retry). O for status 0 and for the retry rule. Evidence for the retry rule: under replay, a retry that replaced the first answer turned 43 recorded challenges into an access error (M). Evidence: the last clause of `check_bot_http_access/2` passes a page that the scanner never received (PR 155). |

A fatal page fetch error (timeout, DNS failure, refused connection, an open port that does not answer) stops the scan before any checker runs, as today. When the first answer is not fatal, a fatal error of the second fetch does not stop the scan: the first answer stays. The scan then has status `failed`, no score and no rank.

### 1.3 Access and discovery (headline, weight 35)

| Id | Stable id | Fate | Points | Applicability | Rule | Source |
| --- | --- | --- | --- | --- | --- | --- |
| 1.2 | `ia.ai-crawler-directives` | changed | 20 | always; skip when the robots.txt evidence is uncertain | A path restriction gives partial only when a disallowed path of an AI crawler group (or the `*` group that the crawler follows) matches the homepage path or the path of a same-origin link of the homepage (at most 200 paths). Else it passes. The match uses the RFC 9309 matcher of the scanner, and reads only the rules whose literal start (the part before `*`, `$`, `%` or a character outside ASCII) is a prefix of the path. To select the rules, the scanner decodes the percent-encoded ASCII characters of the path. A group with more than 5000 rules counts as a restriction without a match. The full matches of one robots.txt share a work budget (pattern length times path length, 10 million in total); past it, the result is a restriction. Crawlers that follow the same group get one decision. When two rules match, the rule with the longest path decides, and `*` and `$` count as characters. 1.2 also judges a robots.txt that 1.1 gives partial for a wrong media type, because crawlers parse it. When robots.txt evidence is uncertain due to a timeout or a transient failure, the skip carries `not_measured_timeout` or `not_measured_unstable_response`; non-fault causes such as an HTML page or a refused connection keep no fault reason code. | P. O for the rule limit and the prefix filter. Evidence: a hostile robots.txt must not make the check slow; 120 unrelated rules with 200 links must not give partial (review finding 14). |
| 1.5 | `ia.meta-robots` | changed | 15 | always | Same grades. The directives come from the `<meta name="robots">` elements of the parsed page, also without quotes. An element in a comment, a script text or a `template` does not count. In `X-Robots-Tag`, the directives after the name of a crawler, such as `otherbot: noindex, nofollow`, apply to that crawler only and do not count. A `noindex` without a crawler name always counts, also after such directives: the HTTP client joins repeated headers, so it can come from a header for every crawler. | P |
| 1.1 | `ia.robots-txt` | changed | 10 | always | The scanner reads `/robots.txt` on the origin of the final homepage URL, for 1.1 and 1.2. CR, LF or CRLF ends a line. A `User-agent` line starts a group for each name, also for a name with digits or spaces, so the rules of `MJ12bot` do not join the group before it. As for Google, the token ends at the first character that is not a letter, `-` or `_`. A name that starts with another character, such as `360Spider`, stays whole. A byte order mark at the start of the file does not count. 2xx with valid groups: pass (a wrong media type: partial, `robots_txt_wrong_content_type`). 2xx with an HTML or challenge page: fail, `robots_txt_not_a_policy`. 2xx with an empty body or only comments: pass, because RFC 9309 allows every crawler, as for a 4xx. 2xx with other text but without a user-agent group: fail, `robots_txt_no_user_agent_group` (same rule). 4xx: pass. 5xx: fail, `robots_txt_server_error`. Transport error: partial (same rule). | P, O for the empty body. Evidence: an empty 200 and a 404 have the same meaning in RFC 9309 (review finding 25). |
| 1.3 | `ia.xml-sitemap` | changed | 10 | always | Same grades. When no candidate is valid, the result names the best one: a sitemap with a problem in its entries before a file that is no sitemap, then the first in order. An HTML page or an empty body at a path that robots.txt does not name is no candidate. A sitemap can have up to 50,000 entries, the limit of the protocol. A `lastmod` can have each form of W3C Datetime, also without a day or without seconds. The scanner reads up to 2,000,000 bytes of one file, and unpacks a gzip file with one member up to the same size. A larger file can be valid (the protocol allows 50 MB), so it gives `skip` with `not_measured_unsupported`, not a fail. An index gets its result from the sampled children that the scanner reads. When robots.txt names a sitemap on another origin and the scanned origin has no file that is a sitemap, the result is the same skip. It percent-encodes the characters outside ASCII of a URL. It reads the `Sitemap:` lines of each robots.txt that 1.1 and 1.2 read, also with a wrong media type. A line can have a space before the colon and a comment after the URL, and CR, LF or CRLF ends it. When no candidate yields a valid, invalid, or unread sitemap and at least one candidate failed with a timeout or a transient failure (408, 429, or 5xx), the result is `skip` with `not_measured_timeout` or `not_measured_unstable_response` from the first faulted candidate. A deadline expiry gives `skip` with `not_measured_timeout`. | P. The slow sample pages of the integrity check (47 recorded `sitemap_integrity_failed` results, PR 155) stay a candidate for the next version (section 1.10). |
| 1.13 | `ia.soft-404` | changed | 10 | always | Same grades. The probe uses the origin of the final homepage URL. A bot challenge with a 2xx status gives partial (`missing_path_unexpected_status`), not a soft 404, unless its title or main heading says that the page does not exist. A probe whose request fails is tried one more time. When the probe cannot complete because of a timeout or an unstable connection, the skip carries `not_measured_timeout` or `not_measured_unstable_response`. A deadline expiry gives `skip` with `not_measured_timeout`. | P |

### 1.4 Readable content (headline, weight 35)

| Id | Stable id | Fate | Points | Applicability | Rule | Source |
| --- | --- | --- | --- | --- | --- | --- |
| 3.1 | `ia.server-rendered-content` | kept | 20 | always | Same rule. | P |
| 3.2 | `ia.heading-hierarchy` | kept | 10 | always | Same rule. The documents lose the unsourced citation claim. | P |
| 3.12 | `ia.document-title` | changed | 10 | always | Same limits. The scanner reads the first `title` element of the parsed page, outside a `template` or an `svg`. The length counts the characters that a browser shows: `&amp;` is one character, and a run of white space is one character. | P |
| 3.6 | `ia.lang-attribute` | changed | 5 | always | The value comes from the parsed `html` element, so a value without quotes counts. | P |
| `ia.semantic-structure` | `ia.semantic-structure` | merged from 3.3 and 3.4 | 15 | always | An element with `role="main"` counts as a main region. Share = two thirds of the share of 3.3 (semantic element coverage) plus one third of an ARIA part: 1 when every repeated landmark has a distinct accessible label, 1/2 when one does not, 0 without any landmark. The count of landmark types (the pass condition of 3.4) is not in the ARIA part, because 3.3 already counts the regions: a landmark element counts one time. | P, O for the exact ARIA part. |
| 3.5 | `ia.image-alt` | changed | 10 | when the page has images | An `img` element with an `alt` attribute counts as described, also with a bare `alt` (the same as an empty value) or a value without quotes. An image in a script text, a comment or a `template` does not count. An image in a `noscript` element counts, because the scanner runs no script. | P |
| 3.7 | `ia.link-text` | kept | 5 | when the page has links | Same rule. | P |
| `ia.site-identity-schema` | `ia.site-identity-schema` | merged from 2.1 and 2.2 | 15 | always | Pass: valid schema.org JSON-LD with an `Organization` or `WebSite` node that has `name` and a `url` on the host of the site (`www.` ignored). Partial (share 1/2): valid JSON-LD without that node, or a node whose `url` is on another host or is not a URL (`site_identity_other_origin`). Fail: no valid JSON-LD. | P, O for the host match. Evidence: a placeholder node `{"name":"x","url":"x"}` passed 15 points (review finding 15). |
| 2.3 | `ia.high-value-schema` | changed | 10 | editorial, product, local business or service pages (checker skip) | The JSON-LD entity of the page gives the page kind first, then the HTML. A subtype in schema.org counts as its primary type: a `Dentist` is a `LocalBusiness`. One `article` element or an `og:type` does not make a homepage an article or a product page. A homepage is the root path, or the path of the page language such as `/nl/`. `LocalBusiness`, `Service` or one `Product` in microdata still gives a page kind. | P |
| 2.4 | `ia.entity-linking` | changed | 5 | when the page has JSON-LD | Same rule. The JSON-LD of each structured data checkpoint comes from the `script` elements of the parsed page with the media type `application/ld+json`, also without quotes or with a parameter. A script in a comment, a `template` or an `svg` does not count. | P |
| 2.6 | `ia.schema-validation` | changed | 5 | when the page has a JSON-LD script with text | A block that is not valid JSON is an issue. Two nodes of one type in a block, for example two `BreadcrumbList` nodes, are valid and give no issue. | P |
| 2.7 | `ia.faq-schema` | changed | 5 | when the page shows a FAQ or has FAQPage | The text match ignores quote styles and invisible characters. The schema covers the FAQ when it has at least as many different questions as the FAQ region. It can leave out a heading around the items that ends with a question mark, on a level that no item has: the title above the first item, or a few headings. A heading that only links to another page is no FAQ. Each question and answer of the schema must be on the page in complete words. Each answer must stand below its own question. When the page shows some questions and then their answers, both must have the same order. | P |
| 2.8 | `ia.author-attribution` | changed | 5 | editorial pages | The page kind comes from the corrected rule of 2.3. The nodes with one `@id` count as one node, as in JSON-LD 1.1: one can give the type and another one the name, or the author of the article. A subtype of `Organization` counts as an author type. A relative `@id` resolves against the page URL. | P |
| 2.9 | `ia.trust-pages` | changed | 5 | always | Same rule. The page fetches run at the same time with a deadline of 5 seconds that does not depend on another probe. A fetch past that deadline leaves the judged pages; when no fetch completes, the result is `skip` with `not_measured_timeout`. | P, O for the judged pages. |

### 1.5 Interaction (headline, weight 15)

The category applies only when 3.1 passes or is partial and at least one of 3.9, 3.10, 3.11, 3.13 or 3.15 applies. 3.14 alone does not make it apply. [P; O for "passes or is partial": a 3.1 that is not measured is no evidence of server content. A property test found that the reading "3.1 does not fail" scores a not-measured 3.1 lower than a failed one (M).]

The proposal rule has one consequence that the scoring invariants of the brief do not allow: when 3.1 changes from fail to pass, the interaction category starts to apply, and a site with weak interaction checks can get a lower headline. The property test lists this as an exception (`headline-properties.test.ts`). The same rule gives a second case: a first interactive element (for example a new form that passes 3.9) makes the category apply, and a failed 3.14 then counts (`review-headline.test.ts` pins it). Section 6 asks the owner about both.

| Id | Stable id | Fate | Points | Applicability | Rule |
| --- | --- | --- | --- | --- | --- |
| 3.13 | `ia.button-names` | changed | 10 | when the page has buttons | A button counts only when a visitor gets it: not a `hidden` or `inert` button, and not a button in a comment or in a `template` that is no shadow root. The name follows the HTML accessibility mapping. A submit or reset input without a `value` has a name, and the `value` of an image input is no name. |
| 3.14 | `ia.aria-hidden` | changed | 10 | when the category applies | An element counts only when the keyboard can reach it: not with a negative `tabindex`, `disabled` or `type="hidden"`, not in a disabled `fieldset`, and not in a container that is hidden or `inert`. |
| 3.9 | `ia.form-labels` | kept | 10 | when the page has form fields | Same rule. |
| 3.10 | `ia.form-autocomplete` | changed | 5 | when applicable fields exist | Same limits. A hidden field without a valid purpose does not count as missing, because it can be a trap for bots. A field in an `aria-hidden` container is hidden too: such a trap often uses only a style sheet and `aria-hidden`. |
| 3.11 | `ia.keyboard-navigation` | kept | 5 | when interactive elements exist | Same rule. |
| 3.15 | `ia.widget-state` | changed | 5 | when widgets or live regions exist | Native `details`, `summary` and `dialog` elements do not count as widgets, because a browser exposes their state. A visible `output` element counts as a live region. |

### 1.6 Agent interfaces (headline, weight 15, conditional)

The category applies only when the scan detects a REST API surface (`api`) or an MCP surface (`mcp`) from an advertisement. Its weight leaves the sum otherwise (D3).

| Surface | Advertisement that detects it | Source |
| --- | --- | --- |
| `api` (REST) | An OpenAPI or Swagger document that 4.5 parsed, or an API catalog (4.10) with a `service-desc` link to an API description. A link to an MCP server card, an agent card, a feed, an XML schema or a docs page is no API description. A plain 200 answer on an OpenAPI path, an API catalog without `service-desc`, an MCP server card or an A2A card does not detect `api`. | P. O for the parsed document. Evidence: a 200 page on `/openapi.json` detected an API (review findings 5 and 6). |
| `mcp` | An MCP server card that 4.4 found at any path (any status other than skip), an AI catalog entry (4.21) of type `application/mcp-server-card+json`, or an MCP server that 4.20 verified. | P |
| `auth` | A `401` with a non-empty `WWW-Authenticate` value on the homepage, a 4.20 result that says the MCP endpoint needs authentication, a `401` of the safe GET of 4.19, or an OAuth metadata document (RFC 8414 or RFC 9728) at its well-known path. An empty `WWW-Authenticate` value is not a signal. | P, O for the empty value. Evidence: an empty header marks a site without auth as protected (PR 154); a 401 on the MCP endpoint did not detect `auth` (review finding 8). |

| Id | Stable id | Fate | Points | Applicability | Rule | Source |
| --- | --- | --- | --- | --- | --- | --- |
| 4.5 | `ia.openapi` | changed | 20 | `api` surface | The check reads the fixed paths first. Without a document there, it reads at most three API descriptions on the scanned origin that the API catalog names. A catalog that names descriptions on other origins only gives `skip` with `not_measured_unsupported`. A fixed path or catalog description that does not answer in time without another document gives `skip` with `not_measured_timeout`. A document without operations (`paths: {}`) gives partial (share 1/2), not pass. | P |
| 4.17 | `ia.openapi-quality` | changed | 10 | `api` surface with an OpenAPI document | The rule reads the types, response schemas and `definitions` of Swagger 2.0, and a list of types or a `const` of OpenAPI 3.1. | P |
| 4.19 | `ia.openapi-live` | changed | 10 | `api` surface | The request uses `host`, `basePath` and `schemes` of Swagger 2.0. For Swagger 2.0, the response media type matches `produces` of the operation or of the document. A documented media type can be a range such as `application/*`. The choice of the first safe GET is a documented limitation. | P |
| 4.22 | `ia.api-errors` | changed | 5 | `api` surface | Same grades. The probe uses the API paths of the document only. A web file such as `/llms.txt` counts with its directory. On a server at the root of the site, the root and `/.well-known/` are no API directory, and a document without an API path gives skip. | P |
| 4.20 | `ia.mcp-live` | changed | 15 | `mcp` surface | Skip, not partial, when the site has no MCP server card and `/mcp` does not answer as an MCP server; a working server advertises the `mcp` surface. A deadline expiry gives `skip` with `not_measured_timeout`. With a server card: a card without an endpoint fails (`mcp_live_endpoint_missing`); a transport that the probe does not speak (SSE) or an endpoint on another origin gives `skip` with `not_measured_unsupported`, never a plain skip. Reason codes come from the closed list of the checker. The scanner reads the endpoint from `transport`, `remotes`, `endpoints` or `mcpServers` of the card. A streamable HTTP server on the scanned origin comes first. The scanner tries the endpoint from a catalog card or a reserved server card before the default endpoint. A 401 challenge with a non-empty WWW-Authenticate header also advertises MCP. | P, O for the card cases. Evidence: a dead advertised server left the category without a fail (review finding 12). |
| `ia.agent-auth-metadata` | `ia.agent-auth-metadata` | merged from 5.12, 5.13 and 5.14 | 10 | `api` or `mcp` surface, and the `auth` surface | Pass: protected resource metadata (RFC 9728) whose `resource` has the origin of the site or of the final URL after redirects, that names an authorization server whose RFC 8414 or OpenID Connect metadata has an `issuer` equal to that server URL, with `S256` in `code_challenge_methods_supported` and a non-empty `scopes_supported` (in either document). Partial (share 1/2): one of the two documents valid by those rules, or an OpenAPI document of the site that declares an `apiKey`, `http`, `oauth2` or `openIdConnect` security scheme and requires one on the document or an operation. Fail: a protected interface without either. The `auth` surface comes from a 401 with a non-empty `WWW-Authenticate` value on the homepage, or from an OAuth document of the site. A JSON object counts as an OAuth document only with a URL in a field of the standard: `issuer`, `authorization_endpoint` or `token_endpoint`, or `resource` for a protected resource. Protected resource metadata without an authorization server does not detect `auth`. | P. O for the origin match and for the API key evidence. Evidence: 5.12 and 5.13 pass a document that names another origin; the API key path of 5.14 passes one sentence of prose and one link (PR 154). |

### 1.7 Bonus (emerging): a separate adoption percentage, no headline effect

| Id | Stable id | Fate | Points | Applicability | Rule | Source |
| --- | --- | --- | --- | --- | --- | --- |
| 1.4 | `ia.llms-txt` | bonus | 15 | always | Same rule. | P |
| 1.7 | `ia.markdown-negotiation` | bonus | 15 | always | Same rule. | P |
| 1.9 | `ia.link-headers` | bonus | 10 | always | Same rule. | P |
| 1.6 | `ia.content-freshness` | bonus | 10 | checker skip | Same rule. | P |
| 1.15 | `ia.pricing-page` | bonus | 10 | checker skip | Same rule. | P |
| 4.3 | `ia.a2a-agent-card` | bonus | 25 | always | Same rule. A card no longer detects the `api` surface. | P |
| 4.4 | `ia.mcp-discovery` | changed, bonus | 10 | always | Use a referenced or inline catalog card, then the reserved `<endpoint>/server-card` location. A card at an older path gives partial credit. Only the MCP surface applies. | P |
| 4.18 | `ia.mcp-server-card` | changed, bonus | 15 | `mcp` surface (checker skip without a card) | The auth part needs a known scheme (`oauth2`, `bearer`, `apiKey`, `none`) or an `https` URL of protected resource metadata, not any non-empty string. | P |
| 4.10 | `ia.api-catalog` | bonus | 10 | always | Same rule. | P |
| 4.11 | `ia.agent-skills-index` | bonus | 10 | always | Same rule. | P |
| 4.21 | `ia.ai-catalog` | bonus | 10 | always | Read ARD and AI catalogs from their homepage links and well-known paths. Full credit requires a valid catalog advertised in the head and the HTTP Link header. | P |
| 4.23 | `ia.api-rate-limits` | bonus | 5 | `api` surface | Same rule. | P |
| 4.24 | `ia.developer-docs-link` | bonus | 5 | `api` or `mcp` surface | Same rule. | P |
| 4.25 | `ia.mcp-apps` | bonus | 10 | `mcp` surface | Same rule. A deadline expiry gives `skip` with `not_measured_timeout`. | P, R4 |
| 4.28 | `ia.sdk-cli` | bonus | 5 | always | Same rule. | P |
| 4.29 | `ia.agent-task-access` | changed, bonus | 5 | checker skip | Skip, not partial with 0 points, when no task surface exists. | P |
| 4.30 | `ia.docs-answer` | bonus | 10 | always | Same rule. | P |
| 5.7 | `ia.cors` | bonus | 10 | `api` surface | Same rule. A 408, 429 or 5xx answer gives `skip` with `not_measured_unstable_response`. | P, O for the reason code. Evidence: these answers move a site between skip and fail without a site change (PR 154). |

### 1.8 Informational (experimental), web security hygiene and AI usage preferences

None of these parts has points or a percentage. The report shows the status of each checkpoint.

| Id | Stable id | Part | Fate | Rule | Source |
| --- | --- | --- | --- | --- | --- |
| 4.1 | `ia.webmcp-declarative` | informational | changed | Accept both `document.modelContext.registerTool()` (top-level `description`, optional `inputSchema`, `annotations`) and `window.toolManager.registerTool()` (`naturalLanguageProperties` with required `description`, `inputSchema`, and `outputSchema`, optional `annotations`, plus `exposedToOrigins` in options) for imperative tool registration. Accept `execute` as a method of the tool object. Identify a Shopify adapter separately from a verified tool definition. Identify declarative form annotations as part of the explainer. The script sources resolve as in a browser: against the page URL, or against a `<base>` element before the script. A data block, a `nomodule` script and a script inside a `<template>` do not count. | P, O for the script sources |
| 4.7 | `ia.webmcp-form-quality` | informational | kept | The 10-character minimum stays a hint. | P |
| 4.9 | `ia.interactive-surface-coverage` | informational | changed | Applies only when the page has a WebMCP signal (4.1 or 4.7 not skip). Else skip. | P |
| 5.10 | `ia.tool-definition-security` | informational | changed | Same rule. A tool with `execute` as a method counts, as in 4.1. | P |
| 5.11 | `ia.auto-submit-risk` | informational | changed | Applies only when the page has a WebMCP signal. Else skip. | O. Evidence: 165 recorded scans pass 5.11 and only 13 of them have a WebMCP tool; the rule rewarded a fact that does not apply (PR 154). |
| 4.12 to 4.15, 4.27 | commerce ids | informational | kept | Same rule. | P |
| 4.16 | `ia.ap2` | informational | changed | Read the AP2 reference URI from `capabilities.extensions[].uri`. Identify older top-level declarations as legacy. | P |
| 4.26 | `ia.nlweb-ask` | informational | kept | Same rule. | P |
| 1.14 | `ia.dns-aid` | informational | moved from bonus | Same rule. | P |
| 5.1 | `ia.https` | hygiene | moved from headline | Same rule. | P (D2) |
| 5.3 | `ia.hsts` | hygiene | moved from headline | Same rule. | P (D2) |
| 5.4 | `ia.csp` | hygiene | moved from headline | Same rule. | P (D2) |
| 5.5 | `ia.x-content-type-options` | hygiene | moved from headline | Same rule. | P (D2) |
| 5.6 | `ia.frame-protection` | hygiene | moved from headline | Same rule. | P (D2) |
| 5.9 | `ia.referrer-policy` | hygiene | moved from headline | Same rule. | P (D2) |
| te.2 | `ia.training-crawler-blocking` | usage preferences | changed | Same rule. The scanner reads the origin of 1.1. | P |
| te.6 | `ia.content-usage` | usage preferences | moved from 1.10 | The usage preferences checker reports the declared `Content-Usage` preference (`found` or `not_found`), with no pass or fail. | P |
| te.7 | `ia.ai-training-token` | usage preferences | new | Reports a robots.txt group for the user agent `__usage_ai-training` and its rules (`found` or `not_found`). | P |
| te.3 | `ia.tdmrep` | usage preferences | changed | Same rule. The scanner reads the origin of 1.1. | P |
| te.4 | `ia.ai-txt` | usage preferences | changed | Same rule; the label says "no documented reader". The scanner reads the origin of 1.1. | P |

### 1.9 Retired under 2027-01

The scanner does not emit a retired checkpoint under `2027-01`. The catalog keeps each retired id with `lifecycle.retired: "2027-01"` and, for a merged id, `replaced_by`.

| Id | Stable id | Replaced by | Reason |
| --- | --- | --- | --- |
| 1.11 | `ia.agents-md` | none | The convention places the file in a code repository. |
| 1.12 | `ia.agent-content-contracts` | none | No specification defines `auth.md` or `pricing.md`. |
| 4.6 | `ia.agents-json` | none | No consumer and no change since 2025-08-21. |
| te.1 | `ia.common-crawl-presence` | none | Unknown in every production scan. |
| te.5 | `ia.web-bot-auth` | none | It measures the key directory of a signer. |
| 2.1 | `ia.json-ld` | `ia.site-identity-schema` | Merged. |
| 2.2 | `ia.organization-schema` | `ia.site-identity-schema` | Merged. |
| 3.3 | `ia.semantic-html` | `ia.semantic-structure` | Merged. |
| 3.4 | `ia.landmarks-aria` | `ia.semantic-structure` | Merged. |
| 5.12 | `ia.oauth-discovery` | `ia.agent-auth-metadata` | Merged. |
| 5.13 | `ia.oauth-protected-resource` | `ia.agent-auth-metadata` | Merged. |
| 5.14 | `ia.agent-auth-readiness` | `ia.agent-auth-metadata` | Merged. |
| 1.10 | `ia.content-usage` | `te.6` (same stable id) | Moved to the usage preferences. |

### 1.10 Weak rules that the proposal keeps (candidates for the next version)

The proposal decides "same rule" for these checkpoints. The methodology notes show a weakness. They stay as they are under `2027-01` (R13). For 3.14 and 3.15, `semanticsReading: "document"` corrects some matches on the parsed document, but the two weaknesses stay.

| Id | Weak rule | Evidence |
| --- | --- | --- |
| 1.5 | `nofollow` alone gives partial, but it does not stop indexing. | PR 155 |
| 3.11, 3.15 | The raw page scans also count text in scripts and comments. | PR 164 |
| 3.14 | The hidden container ends at the first end tag of any name. The check then misses larger containers, mostly closed menus and dialogs that a style sheet hides. | PR 164 |
| 3.7 | The vague link lists depend on the page language. | PR 164 |
| 3.10 | The field name tokens are English only. | PR 164 |
| 3.1 | A tracking pixel in `<noscript>` counts as a fallback. | PR 164 |
| 5.3, 5.4, 5.5, 5.6, 5.9 | The header rules have known gaps (case of `nosniff`, `default-src *`, an empty Referrer-Policy). They are hygiene now and do not move the headline. | PR 154 |
| 1.9 | A link to `llms.txt` passes 1.9 and 1.4 counts the same file. Both are bonus, so the headline does not move. | PR 155 |
| 1.3 | The integrity sample fails the sitemap when a sampled page is slow. | PR 155 |
| 1.2, discovery | A hostile robots.txt with tens of thousands of rules takes seconds in the classification of the old rule (about 6.6 s at load 37 to 70, M). The new path rule reads only the rules with a matching literal start, stops at 5000 rules per group, and has a work budget for the full matches (section 1.3). | review of this change |

### 1.11 Outcomes of the independent review

One independent review read the code of this change. Each finding had a proof test that failed on the reviewed code. The proof tests are in the repository (`review-*.test.ts`).

| # | Finding | Outcome |
| --- | --- | --- |
| 1, 2 | A scan without a headline had category grades (v1, v4, `scoreHeadline`). | Fixed (R7). |
| 3 | The badge kept the grade of an older scan after a new blocked scan. | Fixed: the badge shows no grade when a newer completed scan has no rank. |
| 4 | A timeout of the 4.20 probe removed the score of a site with only an MCP interface. | Fixed (R5, conditional categories). |
| 5, 6 | A plain 200 on an OpenAPI path, or an API catalog without `service-desc`, detected a REST API. | Fixed (section 1.6). |
| 7 | Valid protected resource metadata can lower the headline. | Not changed. The proposal says that OAuth metadata advertises `auth`; the checkpoint then judges the documents. A site with complete metadata passes. |
| 8 | A 401 on the MCP endpoint did not detect `auth`. | Fixed (section 1.6). |
| 9 | A file that names the authorization server of another company passes. | Not changed. A third-party authorization server is a normal setup; the checkpoint checks the `issuer` of that server. |
| 10 | Auth metadata was compared with the requested origin, not the final origin. | Fixed. |
| 11 | `Disallow: /` with a wrong media type skipped 1.2. | Fixed (section 1.3). |
| 12 | A dead advertised MCP server escaped rule R12. | Fixed (4.20). |
| 13 | A 2.9 fetch past the deadline still cost points. | Fixed: 2.9 scores the judged pages only. |
| 14 | The work budget of 1.2 gave partial to large honest sites. | Fixed: the prefix filter sends only possible matches to the matcher, and the budget counts only that work. A follow-up security check showed that rules that start with `*` still reach the matcher for every path (27 s for one check, M); the budget on the full matches bounds it (about 0.5 s, M). |
| 15 | Site identity passed a placeholder or another origin. | Fixed (section 1.4). |
| 16 | The score impact of 3.1 was wrong. | Fixed: the impact sets the status to `pass`. |
| 17 | The usage preferences panel was empty. | Fixed: the panel reads the stored usage preference checks. A declared preference is `pass`, a missing one `skip`, an unknown one `not_measured`; no points. |
| 18 | `/api/v2/rankings` sent `profile.applicable: null`. | Fixed: a boolean from the profile state. |
| 19 | v1 showed the evidence categories of a 2027-01 scan with old grades. | Fixed: under `2027-01`, the v1 and v3 views show the evidence categories without grade and percentage. Contract 4.0 has the headline categories. |
| 20 | API and tool readiness was 100 (A) for a site without an interface. | Fixed: the profile needs a scored Agent interfaces category (`profileRequires`). |
| 21 | Benchmarks counted every 2027-01 checkpoint as stable, and counted blocked scans. | Fixed: the runner writes the tier of the score role (core `standard`, bonus `emerging`, outside the score `experimental`); a scan without a headline under `2027-01` adds no checkpoints to the rates. |
| 22 | A first correct form can lower the headline. | Accepted, documented (section 1.5, question 2). |
| 23 | A hanging MCP server scores above one that answers with an error. | Accepted: a consequence of R4. |
| 24 | A gate with `skip`, and a status that contradicts the share, were scored. | Fixed (section 1.2, R7). |
| 25 | An empty robots.txt (200) failed 1.1 while a 404 passed. | Fixed (section 1.3). |

### 1.12 Scope of each checkpoint

Each checkpoint of `2027-01` has a scope. The scope does not change a score. The checkpoint catalog and the methodology document of the version show it in the field `scope`.

- `page`: the checkpoint judges the scanned page, from its HTML, its headers or its status.
- `origin`: the checkpoint probes a fixed location of the origin or a DNS record.
- `site`: the checkpoint judges a fact about the site, and reads it from the home page or from links on the home page.

The table "Checkpoint scopes" in [page-scans.md](page-scans.md) gives the scope of each checkpoint. A test compares the table with the data of the version. Retired checkpoints and older versions have no scope.

## 2. Version seam

A methodology version is data plus one function, in two layers.

| Layer | Where | What a version supplies |
| --- | --- | --- |
| Checker rules | `packages/scanner/src/checker-rules.ts` | A `CheckerRules` record: one named variant per rule that a version can change (`robotsTxt: "elixir" \| "rfc9309"`, `probeTimeout: "fail" \| "not_measured"`, and the others), and the list of retired ids. The scanner gives the record of the scan version to each checker in `CheckerInput.rules`. A checker never reads the version string; it switches on the variant and ends the switch with a `never` check. |
| Scoring | `packages/scanner/src/methodology-registry.ts` | A `MethodologyRules` value with `checker` (the record above) and `scoreScan`. `defineMethodology` builds an Elixir version as before. `defineHeadlineMethodology` builds a version of the 2027 generation from a `HeadlineVersion` (`methodology-2027-01.ts`: checkpoints with role, category, points and surface rule; four categories with integer weights; gate; bands; profiles) and `scoreHeadline` (`headline-scoring.ts`). |

Rules of the seam:

- A new version that changes one rule adds one variant, sets it in its record, and handles it in one `switch`. No checker is copied.
- `methodology.ts` keeps `methodologyVersion = "2026-10-30"`: the newest Elixir version, whose scanner contract and parity rules depend on it. `current-version.ts` holds the version of new scans (`2027-01`).
- `scoreScan` of the Elixir versions is `scoreWithRules`, as before. Every stored fixture of the Elixir versions keeps its score: `scoring-parity.test.ts`, `parity.test.ts` and the methodology tests pass unchanged, and `pnpm methodology-review` reproduces all 435 recorded scores with the port (M).
- The report package reads the generation of a stored scan (`packages/report/src/generation.ts`): a scan under `2027-01` gets contract 4.0, every older scan keeps contract 3.2.
- Texts for people are message ids of the `scanner` catalog. The texts that only the TypeScript stack uses live in `packages/i18n/catalog/additions/scanner.json`; the conversion of the Gettext catalogs adds them each time.

### Adding a new methodology version

`packages/scanner/src/version-generation.ts` is the single owner of methodology generation and capability lookups. Product code calls `versionGeneration`, `headlineSpecOf`, or `isHeadlineVersion` instead of comparing a version string against `methodology202701` or `"2027-01"`. The oxlint rule `isagentready/no-version-equality` enforces this boundary outside `version-generation.ts` and tests.

To add a new methodology version in the headline generation:

1. Define the new `HeadlineVersion` and `CheckerRules` in a new module (for example `packages/scanner/src/methodology-2027-07.ts`).
2. Add the new `HeadlineVersion` to `headlineVersions` in `packages/scanner/src/version-generation.ts` (newest first). This exposes the new version through `versionGeneration`, `headlineSpecOf`, `isHeadlineVersion`, and page scoring.
3. Register `defineHeadlineMethodology(newSpec, newCheckerRules)` in `methodologyRegistry` in `packages/scanner/src/methodology-registry.ts`.
4. Update per-version tables and literals that still name each version explicitly: `versionsWith202701` in `packages/scanner/src/checkpoint-catalog-2027-01.ts`, `packages/report/src/v4.ts`, `packages/report/src/page/stored-page-scan.ts`, and the SQL version literals in `packages/db`.
5. Update `packages/scanner/src/current-version.ts` when new scans should use the new version by default.

A rule change inside a released version does not add a new methodology version; add an entry to `packages/scanner/src/rule-revisions.ts` instead (see "Corrections inside the version" below).

### Corrections inside the version

A correction fixes a check that gave a wrong result, and the version keeps its name. `packages/scanner/src/rule-revisions.ts` lists the corrections. Each entry holds the checkpoints whose status can change for the same site. The first rules have revision 1, and each entry adds one.

A completed scan stores its revision as `rule_revision` in the scan document. A scan without the field has revision 1. Monitoring reads the field, so a corrected rule gives a neutral result and not a regression. See `docs/architecture/monitoring-domain.md`.

The scan page reads the field too. In the comparison of two scans, a check with a corrected rule is not a new or a resolved issue. One line below the comparison names these checks. The score change and the category changes still include them.

To correct a rule of a released version:

1. Add an entry with the changed checkpoints to `rule-revisions.ts`. Include each checkpoint that reads the result of a corrected one.
2. Change the rule.
3. Update the test `packages/scanner/test/rule-revisions.test.ts`. It fails when `checkerRules202701` changes.

## 3. Determinism

| Rule | Implementation |
| --- | --- |
| A fixed budget per probe | Discovery: one deadline of 12 s from the start of the checker, covering `robots.txt` and every probe in parallel. Security probes (CORS and auth metadata): one deadline of 12 s in parallel. Trust pages: 5 s per fetch, in parallel. Agent protocols under `protocolBudgets: "fixed"`: discovery stage 10 s, live stage 5 s, MCP Apps 1.5 s, each its own budget; under the Elixir rule a later stage got the time that the earlier stage left. The agent protocols checker has a limit of 18 s under this rule (the three budgets plus 1.5 s); each other checker keeps 15 s. See "Discovery budget" below. |
| Our timeout is not measured | `probeTimeoutCheckpoint` gives `skip` with `not_measured_timeout` under `2027-01` (a fail with full points under the Elixir versions). |
| Not measured leaves the denominator | A not-measured headline checkpoint whose surface rule holds is counted apart. |
| Completeness | A headline category is `unavailable` (reason `not_measured`) when its not-measured points are more than 1/4 of its points (applicable plus not measured). One unavailable category makes the scan `incomplete`: no score, no grade, no rank. A checker crash or timeout of a whole category, or a contract error, also makes the scan `incomplete`. |
| The gate | One more homepage fetch after 2 s when the first fails the gate; the first answer stays unless the second passes. |

Measured on the replay of the private recordings (500 recordings, 2 workers):

- After the review fixes, two complete runs (machine load 14 to 26, about 110 s each) give the same outcome, score, grade, surfaces and status of every checkpoint for 500 of 500 recordings (M).
- An earlier pair of runs at load 17 to 70 had 4 different statuses, all bonus checkpoints of the agent protocol discovery stage (4.3, 4.4, 4.10, 4.11), and no different headline (M). The load of the machine is the cause (I): the replay has no network latency, so only CPU starvation can expire a budget.
- The retest directory holds Elixir rescans (results under `2026-10-30`, no raw responses), so it cannot be replayed under the `2027-01` checkers. The test-retest from the new scan origin ran on 2026-12-05 (section 7, item 4).

### Discovery budget

The discovery stage had a budget of 7 s until 2026-12-05. The shadow run of 2026-12-04 hit that budget in 386 of 4 960 completed scans (7.8 percent, shadow-period.md). A timeout makes 4.4, 4.5, 4.18 and 4.20 "not measured", and a scan with too many not-measured points is incomplete. The owner decided on 2026-12-05 to raise the budget to 10 s (decision 4 of the cutover). The test-retest of section 7 confirmed it: on the same 397 sites the discovery timeouts fell from 9.6 percent at 7 s to 4.3 percent at 10 s (M).

- The three stages can now take 16.5 s together. The scanner limit of one checker was 15 s, so a slow site would lose the whole category. The agent protocols checker therefore has a limit of 18 s under `protocolBudgets: "fixed"`. The Elixir versions keep 15 s.
- `maxDurationMillis` grows from 110 s to 113 s. The scan deadline of the pipeline (150 s) does not change.
- Tests: `packages/scanner/test/checkers/protocol-budget-2027.test.ts` (a card after 9 s is measured, after 10 s it is not) and `packages/scanner/test/scanner.test.ts` (the checker limit of each version).

## 4. What a page and an endpoint read

### Endpoints

| Endpoint | Contract | Change |
| --- | --- | --- |
| `GET /api/v2/scans/{domain}/report` | 4.0 (`ScanReportV4` in `openapi.json`) | New. 200 for a latest completed scan under `2027-01`; 409 `report_contract_v3` for an older scan; 404 without a completed scan. `locale=nl` gives Dutch texts. |
| `GET /api/v1/scan/{domain}` | v1 | Same shape. A `2027-01` scan has its evidence categories (five ids) with the checkpoint ids of the version, without grade and percentage, and `overall_score: null` when it is not measurable or incomplete. The `profiles` take `applicable`, `completeness` and the grade bands of `2027-01`, so they agree with contract 4.0. |
| `GET /api/v1/rankings`, `GET /api/v2/rankings`, the rankings page | v1, v2, page view | The latest completed scan must have a ranking score and use `2027-01`. Migration 0013 applies this rule to each website. The triggers of 0011 update the counts and category rows. A pending scan keeps the previous result visible. Green starts at 75 and orange starts at 60. The published profile field `applicable` stays a boolean. |
| `GET /api/v2/methodology`, `/changelog`, `/{version}`, `/{version}/scoring`, `GET /api/v2/checkpoints`, `/{id}` | published schemas | The current version is `2027-01`. The changelog lists `2027-01` first. The checkpoint list of `2027-01` holds the merged checkpoints and, with `include_retired`, the retired ids with `replaced_by`. Each checkpoint of `2027-01` has a `scope` (section 1.12). Older versions keep their documents. |

`apps/api/contract/accepted-differences.json` lists each accepted difference with a reason, and `pnpm api:contract` refuses any other difference. For `2027-01` these are the path `/api/v2/scans/{domain}/report`, the schema `ScanReportV4`, and the optional field `scope` of a checkpoint definition. `oasdiff breaking` reports nothing (M).

### What the scan page reads (branch `feat/pages-scan`)

From `GET /api/v2/scans/{domain}/report` (contract 4.0), never from a fixed list:

- `outcome.status` (`scored`, `not_measurable`, `incomplete`) and `outcome.reason`. Show "not measurable" with `access_gate` and no grade. When the gate fails, `access_gate` holds the gate checkpoint, `blocker` (the reason, the reason code, the HTTP status and a message), `remedy` (an id and a message) and `robots_policy` (the statuses of 1.1 and 1.2 and the robots.txt groups with their agents and directives). Each message has an `id`, `bindings` and the `text` in the locale of the report. A not-measurable report has no checkpoint in a category, no panel and no issue: the scanner read the page that blocked it, not the site. See [public-report.md](public-report.md), "A not-measurable scan".
- `overall_score`, `letter_grade` (`null` unless scored) and `grade_bands` for the scale.
- `categories[]`: `id`, `label`, `weight`, `state` (`scored`, `not_applicable`, `unavailable`), `percentage`, `grade`, `unavailable_reason`, `checkpoints[]`. Hide or grey a `not_applicable` category; never show 0 for it.
- `panels[]`: `id`, `label`, `note`, `adoption_percentage` (bonus only), `checkpoints[]`. A panel never changes the score (`affects_headline: false`).
- Each checkpoint: `checkpoint_id`, `legacy_ids`, `name`, `role`, `status` (with `not_measured`), `share`, `score`, `max_score`, `applicable`, `details`, `recommendation`, `why`, `references`, `fix`, `verify`, `detail_url`.
- `issues[]`, sorted by the gain of the headline score, then by `potential_gain`, then by `checkpoint_id`; `score_impact` is `null` when the scan has no score.
- `profiles` (three, each with `state`).

### What the rankings page reads

- `GET /api/v2/rankings`: the rows of `2027-01` only, with `methodology_version` on each row. Colours from the bands above.
- A site with only an older scan: `GET /api/v1/scan/{domain}` shows its result with its `methodology_version`; the page labels it "earlier methodology, not ranked".
- The sites without a rank have three lists: not measurable, incomplete and historical. The table `unranked_results` (migration 0015) holds their rows, and `/:locale/rankings/not-measurable` shows the first list.
- `packages/rankings-page` now takes the grade and colour bands of `2027-01` (`current-version.ts`). The category tabs use the four headline categories. The column `scans.ranking_headline` (migration 0015) stores their percentages. The compare page shows the reason of a not-measurable side.

### What the PDF report and the OG card read (`packages/rendering`)

The PDF and OG renderers read the 4.0 snapshot for the requested locale. `reportV4Model` cleans and bounds each text of the report, and the two templates read only that model. [rendering.md](rendering.md), section "Report 4.0", describes the layout of each output. Earlier scans use the 3.2 renderer.

- The colour of a score comes from the grade bands of the report: the two highest bands are green, the third band is orange, every lower score is red. Under `2027-01` this gives green from 75 and orange from 60.
- A not-measurable scan has no score, no grade, no grade scale and no action plan in either output. Its issues describe the challenge or error page, so the renderers show none of them.

## 5. Measured results

Data: the private recordings (500 directories; 435 with a recorded result, 65 recorded scan failures). Aggregates only. Method: the implementation lane (`METHODOLOGY_REVIEW_MODE=implementation`) replays each recording through the real scanner under `2027-01`; `METHODOLOGY_REVIEW_MODE=summary` prints the aggregates. The simulation (`pnpm methodology-review`) reproduces all 435 recorded scores under `2026-10-30` with its own rules and with the port, so its numbers are the prediction of the proposal (M).

### Outcomes and grades (recordings)

| Outcome | `2026-10-30` (recorded) | Proposal (simulation) | `2027-01` (implementation) |
| --- | --- | --- | --- |
| A+ | 48 | 0 | 0 |
| A | 104 | 131 | 127 |
| B | 60 | 100 | 114 |
| C | 76 | 30 | 25 |
| D | 117 | 12 | 10 |
| F | 17 | 38 | 11 |
| Not measurable | 0 | 111 | 139 (challenge 89, access error 42, blocked 8) |
| Incomplete (no score) | 13 | 13 | 9 (checker failed 8, not measured 1) |
| Scan failed (no result) | 65 | not in the sample | 65 |

### Movement (recordings scored under both versions)

| Measure | Proposal | Implementation |
| --- | --- | --- |
| Scored under both | 311 | 282 |
| Mean change | +5.6 (median +4) | +6.3 (median +5) |
| Rank correlation (Spearman) | 0.928 | 0.864 |
| Down by 5 points or more | 5 | 9 |
| Up by 5 points or more | not reported | 144 |
| Score quantiles p10, p50, p90 (scored under both) | not reported | 54, 81, 96 before; 67, 88, 97 after |

Largest movers (10 points or more): 86 up, 3 down. Causes of the moves up, as flags (one mover can have several): weak security headers that left the headline 61; the 1.2 path rule 49; a page without valid JSON-LD (site identity merge) 42; the 1.1 status rule 6; the interaction category that does not apply 3; the agent interfaces category 2; no server-rendered content 2. The 3 movers down all have a scored agent interfaces category; 2 of them also lose the 1.2 path credit.

Category states over the 287 scored recordings: Access and discovery and Readable content scored 287; Interaction scored 273, not applicable 14; Agent interfaces scored 70, not applicable 215, unavailable 2 (all points not measured; the scan keeps its score, R5).

These numbers include the review fixes (section 1.11). Before the fixes, the same lane gave A 130, B 109, C 26, incomplete 10 and a rank correlation of 0.887 (M). The stricter surface rules (an API needs a parsed document) and the site identity host match cause most of the difference (I).

### Prediction against implementation

| Difference | Cause |
| --- | --- |
| Not measurable 139, predicted 111 | The status-0 rule (O): 29 recordings where the scanner got no page passed 1.8 under `2026-10-30` and were scored on an empty page. One recording moves the other way. 111 + 29 - 1 = 139 (M). |
| F 11, predicted 38 | The same 29 pages had low scores under the proposal simulation; they are now not measurable. The real 1.1 rule and the partial share of the site identity merge raise some low scores (I). |
| Mean change +6.3, predicted +5.6 | The simulation used the weighted mean of the old results for a merged checkpoint. The real rules give half the share for JSON-LD without a site identity node and score the ARIA part of the semantic structure without the count of landmark types; both raise many sites (I, consistent with the mover causes). |
| Rank correlation 0.864, predicted 0.928 | The same rule effects compress the top (the p90 moves from 96 to 97, M), and the stricter site identity rule moves sites with JSON-LD of another host down inside the middle (I). |
| Incomplete 9, predicted 13 | The replay finishes categories that the recorded Elixir scan lost to its 15 s budget, and a conditional category without measured points no longer makes a scan incomplete (R5) (I). |

### Mutation sample and ranking restart

The bounded Fallow run sampled the headline scorer, rational arithmetic and version data. It used two workers, one mutation per line and a 20-minute budget.
The run reported 32 survivors, seven unstable results and 77 mutations without coverage. Sampling, runner discovery and the time budget limited the result.

Direct Vitest replays applied each surviving edit to an isolated scanner copy. The tests rejected 23 edits.
The remaining nine edits leave the published decisions unchanged for valid inputs of this version:

- The former numeric guard returned the same diagnostic through its fallback. The final guard returns that diagnostic directly.
- A scored input contains every profile checkpoint. Each evidence category has a checkpoint list.
- A full share for an applicable headline checkpoint cannot remove the headline.
- The registry accepts category records. A nonstring category name cannot match the set of failed checker names.
- Only headline checkpoints have a headline category. Bonus points cannot be negative.

A SQLite rehearsal used the recordings with an integer historical score. Migration 0013 preserved all 422 historical scores and cleared the old ranking.
After the new completions, 282 sites qualified. The score counts matched the replay results before and after a full rebuild.

## 6. Questions for the owner

Each question has my recommendation; the code implements the recommendation.

1. **A page that the scanner never receives (status 0) is "not measurable".** Under `2026-10-30` it passed 1.8 and the site got a score from an empty page. Moves 29 of 435 completed recordings (6.7 percent) from a score (mostly D) to "not measurable" (M). Recommendation: keep it. It is the reading of D1 for "an error page for the scanner".
2. **The interaction rule can lower a score when 3.1 starts to pass or a first interactive element appears.** The proposal applies Interaction only when the server HTML has content and an interactive checkpoint applies. When 3.1 changes from fail to pass, or a site adds its first form, the category starts to apply, and weak interaction checks (for example a failed 3.14) can lower the headline. Recommendation: keep the proposal rule for `2027-01` (it stops credit for an empty page) and record the exception; reconsider at the next version with the alternative "Interaction applies when an interactive checkpoint applies, whatever 3.1 says".
3. **The completeness limit of 1/4.** 1 of 435 completed recordings is incomplete because of not-measured points (M). Recommendation: keep 1/4.
4. **Hygiene, informational and usage preference panels have no percentage.** Only the bonus panel has an adoption percentage, as the proposal says. Recommendation: keep.
5. **Web Bot Auth signatures for the scanner.** The proposal expects them after the cutover. They need a key pair, its storage as a secret and the publication of the key directory. Recommendation: decide the key ownership before the cutover; this change does not sign requests.

## 7. Cutover

### What this change does

- New scans use `2027-01` (`currentMethodologyVersion`); the runner stores the roles of the version; the ranking projection ranks a scan only when it is scored and of the current version.
- Migration 0013 removes sites with an older latest scan from the ranking. Each scan keeps its historical score. On the first day the rankings are empty until sites are rescanned.
- The methodology, scoring, changelog and checkpoint endpoints show `2027-01` and keep the older versions.

### The steps of the cutover

The cutover is complete. This list is the record of its steps. Step 5 is open: the scanner does not sign its requests.

1. Complete the conversion parity checks first. Run `packages/db/conversion/rebuild_projections.sql` after the data load. Check the current ranking with `packages/db/conversion/verify.sql`.
2. Schedule a rescan of the ranked cohort (D5), so the rankings fill.
3. Measure the 1.8 rate from the Cloudflare scan origin before the release (proposal, D1).
4. Run the test-retest of the release procedure on an unloaded machine (at least 300 pairs) and check 1.3 and 4.20 against the 5 percent bound. Done on 2026-12-05 with 396 pairs: 1.3 4.3 percent, 4.20 2.4 percent (shadow-period.md, "Test-retest and access check"). The interval of 1.3 reaches 7.0 percent; the owner decides (cutover runbook, gap 8).
5. Decide question 5 (Web Bot Auth).
6. Give the rankings page a list of not-measurable sites (section 4). Done.
7. Check the measured effect of MCP discovery before cutover. A catalog can affect headline checkpoint 4.20 and the applicability of Agent interfaces. Checkpoint 4.4 gives bonus points. AP2 and WebMCP are informational. Done on 2026-12-05: MCP is the only interface evidence in 8.8 percent of the scored scans, and the effect is stable between two scans (shadow-period.md).
8. The discovery documents of the Worker (`/.well-known/*`, `llms.txt` texts) name `2027-01`. Done: the checkpoint index of `llms-full.txt` comes from the `2027-01` catalog (`apps/web/scripts/checkpoint-index.ts`).

### Announcement (draft for the owner)

> IsAgentReady.com scores websites with a new methodology from today: version 2027-01.
>
> - The score now covers four parts: Access and discovery, Readable content, Interaction, and Agent interfaces when a site has an API or an MCP server.
> - Security headers move to a separate "Web security hygiene" panel. They protect browsers, and no AI agent documents a use of them.
> - When our scanner gets a bot challenge, a block or an error page, the site is "not measurable". It gets no score and no grade, because we could not see the site.
> - Grades now have five bands: A from 90, B from 75, C from 60, D from 40, F below 40.
> - A slow answer to one of our checks is "not measured", never a fail.
> - The rankings start again: they compare scans of the new version only. Rescan your site to enter.
>
> Earlier scans keep their score and their methodology. The full list of changes is in the methodology changelog.
