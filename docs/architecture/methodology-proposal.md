# Methodology proposal: the first version of the TypeScript stack

Status: approved by the owner on 2026-12-02, with option A for each of the decisions D1 to D5. Implementation follows the merge of the baseline checkers. The evidence (`methodology-review.md`) and the simulation (`tools/methodology-review/`) are private records. They are not in this repository. Labels: **M** measured, **S** source (numbers refer to the sources of the review), **J** judgment.

Working version id: `2027-01` (the release date replaces it). The cutover already changes the scan origin and the HTML parser (cloudflare-migration-plan.md, "The cutover is a methodology event"), so this version carries the redesign at the same moment.

## Decisions for the owner

| # | Decision | Option A | Option B | Trade-off |
|---|---|---|---|---|
| D1 | What happens when the homepage is a bot challenge, a block or an error page for the scanner | **Recommended. Not measurable**: no score, no grade, no rank. The report shows an access finding and the robots.txt policy. | **Capped**: compute the score as usual and cap it at 19 (grade F). | The scanner saw the WAF, not the site, so a score from the challenge page measures nothing about the site. A gives no grade; B makes the barrier visible as a grade. Under A, a site that blocks every agent gets no grade, while an open site with gaps gets a D: say so on the report. The 1.8 rate depends on the scan origin: 26 percent of the scored recordings from a residential connection, 7.2 percent of production sites from Fly.io, unknown from Cloudflare. Measure 1.8 from the new origin before this decision. The claim that a WAF admits verified agents that it blocks for the scanner is a judgment; no measurement in this review tests it. [M:R1, M:P1, J] |
| D2 | The HTTP security headers (HSTS, CSP, X-Content-Type-Options, frame options, Referrer-Policy) | **Recommended. Out of the headline**: an informational "Web security hygiene" panel with the same checks. | **In the headline** as a fifth category with 15 percent weight. | The reason for A is a judgment: no crawler, AI search system or browser agent documents use of these headers. The data does not show that the score steers owners to them: owners close header gaps at the same rate as content gaps. B keeps continuity: rank correlation 0.945 with A, same grade for 236 of 311 recordings, largest difference 15 points. [J, M:P2, M:S1] |
| D3 | API, MCP and OAuth checks (agent interfaces) | **Recommended. A conditional category** with 15 percent weight, as today, but with surfaces detected from advertisements (rule 2 below). | **A separate interface score** next to the headline. | MCP and OpenAPI pass the three tests of the promise, and the peer scanners count interface checks when they detect an interface. Under A a site is judged on its interface when it has one: 42 of the 70 recorded sites with an interface score lower with the category than without it (median 3 points, at most 14). B keeps the website headline the same for sites with and without an interface. A and B give the same grade for 293 of 311 recordings, largest difference 14 points. [M:R1, M:S1, S8, S45] |
| D4 | Grade bands | **Recommended. Five bands**: A 90 to 100, B 75 to 89, C 60 to 74, D 40 to 59, F 0 to 39, plus "not measurable". | **Keep the six current bands** (A+ 95, A 80, B 70, C 40, D 20, F 0). | The proposed rules raise most scores and compress the top: 21.9 percent of the scored recordings reach 95 or more (11.4 percent now). Under B, A and A+ would hold 61.4 percent of all production sites. Under A, A or B holds 70.0 percent of all sites (77.7 percent of the sites with a score), and the new F band holds 4.9 percent. The cut points are a policy choice; the review found no natural break in the distribution. [M:S1, J] |
| D5 | Rankings after the release | **Recommended. Restart**: rankings show only scans under the new version. Sites move in when they are rescanned. A scheduled rescan of the ranked cohort fills them. | **Mixed** for a transition period, with a version label per row. | A keeps every ranking internally comparable. B keeps the rankings full on the first day. [J] |

The rest of this document describes the recommended options. Each other option is a small change to one section.

## The promise

> The IsAgentReady score tells how many of the documented conditions that current AI crawlers, AI search systems and browser agents depend on to reach, read and use a website are met, as one unauthenticated scan observes them. It does not measure or predict citations, traffic or task success.

A checkpoint is in the headline only when it passes three tests: the condition is documented, it affects what an agent can reach, read or use, and one scan can observe it with a stable result. Checkpoints that fail a test go to the bonus component, the informational evidence, the usage preferences or retirement.

## Structure

| Part | Content | Effect on the headline |
|---|---|---|
| Access gate | Homepage reachable without a challenge (1.8) | When it fails, the scan is not measurable (D1) |
| Headline | Access and discovery, Readable content, Interaction, and Agent interfaces when an interface is detected | The score and the grade |
| Bonus (emerging) | Discovery files and protocols with a standard or a consumer, but not both | None; shown as an adoption percentage |
| Informational (experimental) | WebMCP, commerce protocols, NLWeb, DNS-AID | None |
| Web security hygiene | HTTPS, HSTS, CSP, X-Content-Type-Options, frame options, Referrer-Policy | None (D2) |
| AI usage preferences | Training crawler rules, Content-Usage, the shared training token, TDMRep, ai.txt | None |

### Headline categories and weights

| Category | Weight | What it covers | Why this weight |
|---|---|---|---|
| Access and discovery | 35 | robots.txt, crawler directives, meta robots, sitemap, soft-404 hygiene | Every agent needs it. The evidence is standard-based (S1, S2, S7) and measured for the effect of client rendering and bot access (S36, M:R1). |
| Readable content | 35 | Server-rendered content, headings, title, language, semantic structure, alt text, link text, structured data, trust pages | Every reading agent needs it. Server rendering has the strongest measured evidence (S36). Structured data is indirect (S7, S37, S38), so it has fewer points than today. |
| Interaction | 15 | Form labels, autocomplete, keyboard use, button names, aria-hidden, widget state | Browser agents read the accessibility tree (S39, S40, S41). The category applies only when the server HTML has content (3.1 does not fail) and at least one check that needs an interactive element applies; 3.14 alone does not make it apply. |
| Agent interfaces | 15, only when an interface is detected | OpenAPI, its quality and live check, API errors, live MCP, auth metadata | Agents that use an API or MCP server depend on these (S18). A site without an interface does not get the category; its weight leaves the sum (D3). |

The weights follow from the breadth of the evidence. They are a policy choice. Other reasonable weights give a similar order of sites (rank correlations 0.979 to 0.987 with the recommended weights), but not the same grades: 266 to 281 of 311 recordings keep their grade, and a score moves by up to 14 points. [M:S1]

## Checkpoints

Columns: legacy id and stable id, role, category, maximum points, applicability, and the rule. "Same rule" means that the checker rule of `2026-10-30` stays. A rule change names the change. A merged checkpoint gets a new stable id; the old ids stay in the catalog with `lifecycle.retired` and `replaced_by`.

### Access gate

| Id | Checkpoint | Rule |
|---|---|---|
| 1.8 `ia.bot-accessibility` | HTTP bot access | Same probe. A fail (challenge, block, HTTP error) makes the scan not measurable (D1). The checker retries the homepage one time after 2 seconds before it concludes a fail, to cut WAF noise. The scanner identifies itself with Web Bot Auth signatures after the cutover, so a WAF that admits signed agents can admit it. Whether WAFs do so for the scanner is not measured. |

### Access and discovery (35 percent)

| Id | Checkpoint | Points | Applicability | Rule |
|---|---|---|---|---|
| 1.2 `ia.ai-crawler-directives` | AI crawler directives | 20 | always (skip when robots.txt evidence is uncertain) | Changed: a disallowed path gives partial only when it covers the homepage or a same-origin page that the homepage links, for a readiness agent. A disallow of a path that the homepage does not link (for example `/wp-admin/`) passes. |
| 1.5 `ia.meta-robots` | Meta robots and X-Robots-Tag | 15 | always | Same rule. |
| 1.1 `ia.robots-txt` | robots.txt | 10 | always | Changed: 200 with valid groups passes. A 4xx now passes instead of skipping, because RFC 9309 section 2.3.1.3 then allows every crawler. A 5xx now fails instead of giving partial, because section 2.3.1.4 then makes crawlers assume a complete disallow. A 2xx that is not a robots.txt file (for example a challenge page) keeps its fail with the new reason `robots_txt_not_a_policy`. A wrong media type gives partial instead of fail, because crawlers parse the file anyway (section 2.2.2 allows them to bridge mismatches). A transport error stays partial. |
| 1.3 `ia.xml-sitemap` | XML sitemap | 10 | always | Same rule. A deadline expiry gives skip, not fail. |
| 1.13 `ia.soft-404` | Soft-404 hygiene | 10 | always | Same rule. Reduce the skip rate: a probe that cannot run is retried one time. |

### Readable content (35 percent)

| Id | Checkpoint | Points | Applicability | Rule |
|---|---|---|---|---|
| 3.1 `ia.server-rendered-content` | Server-rendered content | 20 | always | Same rule. |
| 3.2 `ia.heading-hierarchy` | Heading hierarchy | 10 | always | Same rule. Remove the unsourced citation claim from the documents. |
| 3.12 `ia.document-title` | Document title | 10 | always | Same rule. |
| 3.6 `ia.lang-attribute` | Language attribute | 5 | always | Same rule. |
| 3.3 + 3.4 `ia.semantic-structure` | Semantic structure and landmarks | 15 | always | Merged. Score: 3.3 element coverage (two thirds) plus additive ARIA attributes of 3.4 (one third). A landmark element counts one time. |
| 3.5 `ia.image-alt` | Image alt text | 10 | when the page has images | Same rule. |
| 3.7 `ia.link-text` | Descriptive link texts | 5 | when the page has links | Same rule. |
| 2.1 + 2.2 `ia.site-identity-schema` | Site identity in JSON-LD | 15 | always | Merged. Pass: valid schema.org JSON-LD with an `Organization` or `WebSite` that has `name` and `url`. Partial (half the points): valid JSON-LD without that identity. Fail: no valid JSON-LD. |
| 2.3 `ia.high-value-schema` | Content type schema | 10 | editorial, product, local business or service pages | Same rule. |
| 2.4 `ia.entity-linking` | Entity linking | 5 | when the page has JSON-LD | Same rule. |
| 2.6 `ia.schema-validation` | Schema validation | 5 | when the page has JSON-LD | Same rule. |
| 2.7 `ia.faq-schema` | FAQPage schema | 5 | when the page shows a FAQ or has FAQPage | Same rule. |
| 2.8 `ia.author-attribution` | Author attribution | 5 | editorial pages | Same rule. |
| 2.9 `ia.trust-pages` | Trust anchor pages | 5 | always | Same rule. Give the three page fetches their own deadline, so a slow site does not fail the check. |

### Interaction (15 percent)

The category applies only when 3.1 does not fail and at least one of 3.9, 3.10, 3.11, 3.13 or 3.15 applies.

| Id | Checkpoint | Points | Applicability | Rule |
|---|---|---|---|---|
| 3.13 `ia.button-names` | Button accessible names | 10 | when the page has buttons | Same rule. |
| 3.14 `ia.aria-hidden` | aria-hidden misuse | 10 | when the category applies | Same rule. |
| 3.9 `ia.form-labels` | Form label coverage | 10 | when the page has form fields | Same rule. |
| 3.10 `ia.form-autocomplete` | Form autocomplete | 5 | when applicable fields exist | Same rule. |
| 3.11 `ia.keyboard-navigation` | Keyboard navigability | 5 | when interactive elements exist | Same rule. |
| 3.15 `ia.widget-state` | Dynamic widget state | 5 | when widgets or live regions exist | Same rule. |

### Agent interfaces (15 percent, when an interface is detected)

A surface is detected from an advertisement, not from a pass (rule 2 of the arithmetic rules): an OpenAPI link or document, an API catalog `service-desc`, an MCP server card or AI catalog entry, or a `401` with `WWW-Authenticate` on an interface path. A broken advertised interface therefore fails here.

| Id | Checkpoint | Points | Applicability | Rule |
|---|---|---|---|---|
| 4.5 `ia.openapi` | OpenAPI | 20 | REST API surface | Changed applicability: the REST surface comes from an OpenAPI advertisement or an API catalog `service-desc`. An MCP server card or an A2A card no longer makes 4.5 apply. In the recordings this change has no effect, because every recorded `api` surface also has an API catalog. Changed rule: a document without operations (`paths: {}`) gives partial, not pass, so 4.5 and 4.17 no longer judge one document in opposite ways. |
| 4.17 `ia.openapi-quality` | OpenAPI actionability | 10 | REST API surface with an OpenAPI document | Same rule. |
| 4.19 `ia.openapi-live` | Live OpenAPI verification | 10 | REST API surface | Same rule. |
| 4.22 `ia.api-errors` | API error responses | 5 | REST API surface | Same rule. |
| 4.20 `ia.mcp-live` | Live MCP verification | 15 | MCP surface | Changed: skip (not partial) when the site has no MCP surface. Discover the endpoint from the AI catalog entries of type `application/mcp-server-card+json`, then `<endpoint>/server-card`, then `/mcp`. A deadline expiry gives "not measured" (skip with a reason), not fail. Reason codes come from a fixed list; the error text of a server never becomes a reason code. |
| 5.12 + 5.13 + 5.14 `ia.agent-auth-metadata` | Agent auth metadata | 10 | REST or MCP surface that answers 401 or advertises OAuth | Merged. Pass: protected resource metadata (RFC 9728) that names an authorization server with RFC 8414 or OpenID Connect metadata, PKCE `S256` and scopes. Partial: one of the two documents, or documented self-serve API keys with scopes. Fail: a protected interface without either. Applicability no longer depends on a pass of the same checks. |

### Bonus (emerging)

The bonus component keeps its current form: a separate percentage that never changes the headline.

| Id | Checkpoint | Points | Rule change |
|---|---|---|---|
| 1.4 | llms.txt | 15 | none |
| 1.7 | Markdown negotiation | 15 | none |
| 1.9 | Link headers and discovery links | 10 | none |
| 1.6 | Content freshness | 10 | none |
| 1.15 | First-party pricing page | 10 | none |
| 4.3 | A2A agent card | 25 | none |
| 4.4 | MCP server card | 10 | Discover through the AI catalog and `<endpoint>/server-card`. Keep the old paths as a legacy partial. Stop emitting the `api` surface. |
| 4.18 | MCP server card quality | 15 | The auth part needs a known scheme or a protected resource metadata URL, not any non-empty string. |
| 4.10 | API catalog (RFC 9727) | 10 | none |
| 4.11 | Agent Skills index | 10 | none |
| 4.21 | AI catalog | 10 | Read `/.well-known/ard.json` and `/.well-known/ai-catalog.json`, and the relations `ard` and `ai-catalog`. |
| 4.23 | API rate-limit headers | 5 | none |
| 4.24 | Developer docs link | 5 | none |
| 4.25 | MCP Apps UI resources | 10 | none |
| 4.28 | SDKs and CLI | 5 | none |
| 4.29 | Agent task access | 5 | Skip (not partial with 0 points) when no task surface exists. |
| 4.30 | Docs pages that answer | 10 | none |
| 5.7 | CORS | 10 | none |

### Informational (experimental)

| Id | Checkpoint | Rule change |
|---|---|---|
| 4.1, 4.7, 4.9, 5.10, 5.11 | WebMCP checks | Label declarative signals "explainer, not in the specification since 2026-10-08". Keep the imperative detection. 4.1 labels the Shopify adapter signature as "adapter present", because no tool definition is read. 4.9 (surface coverage) applies only when the site has WebMCP signals, so a site with forms that does not use the draft is not marked as a defect. |
| 4.12, 4.13, 4.14, 4.15, 4.27 | Commerce protocols | none |
| 4.16 | AP2 | Read `capabilities.extensions[].uri` and accept the reference URI `https://github.com/google-agentic-commerce/ap2/v1`. |
| 4.26 | NLWeb | none |
| 1.14 | DNS-AID | Moved from bonus. |

### Web security hygiene (not in the headline, D2)

5.1 HTTPS, 5.3 HSTS, 5.4 CSP, 5.5 X-Content-Type-Options, 5.6 frame options and 5.9 Referrer-Policy keep their rules. The report shows them in their own panel with the text "browser security, not used by agents". 5.1 passes on every production site, so it carries no information in the headline.

### AI usage preferences (not scored)

| Id | Check | Rule |
|---|---|---|
| te.2 | Training crawler blocking | Same rule. |
| 1.10 (new id `te.6`) | Content-Usage preferences | Moved from bonus. Report the declared preference, no pass or fail. |
| te.7 (new) | Shared AI training token | Report a robots.txt group for `__usage_ai-training` and its rules (S11, S12). |
| te.3 | TDMRep | Same rule. |
| te.4 | ai.txt | Same rule, labelled "no documented reader". |

### Retired

| Id | Reason |
|---|---|
| 1.11 AGENTS.md | The convention places the file in a code repository. No agent documents a read of a website root file. (S13) |
| 1.12 Agent content contracts | No specification defines `auth.md` or `pricing.md`. |
| 4.6 agents.json | No consumer and no change since 2025-08-21. (S22) |
| te.1 Common Crawl presence | Unknown in every production scan. (M:P5) |
| te.5 Web Bot Auth directory | Measures the key directory of a signer, not readiness of a website. (S33) |
| 2.1, 2.2, 3.3, 3.4, 5.12, 5.13, 5.14 | Replaced by the merged checkpoints above. |

## Aggregate

```text
if any checker failed:                 status = incomplete, score = null
else if 1.8 fails:                     status = not_measurable, score = null      (D1)
else:
  for each headline category c:
    applicable(c) = checkpoints of c whose applicability holds and whose status is not skip
    if c is Interaction and (3.1 fails or no interactive checkpoint applies): c does not apply
    if c is Agent interfaces and no interface surface is detected: c does not apply
    if points(applicable(c)) > 0:
      pct(c) = earned(applicable(c)) / points(applicable(c)) * 100
  score = round( sum(w(c) * pct(c)) / sum(w(c)) )     over categories with a pct
          (rational arithmetic; half away from zero; 99 when the value is below 100)
  status = scored
bonus_score and informational results as today
```

The categories renormalize as today. A category without applicable checkpoints leaves the weight sum.

### Arithmetic rules of the version

The TypeScript port of the scoring (pull request 148) lists 14 weak or accidental rules of the current implementation in its "Methodology notes". The port keeps them for stored scans. The new version replaces each one with an explicit rule. [S: pull request 148, J]

| # | Note of the port | Rule of the new version |
|---|---|---|
| 1 | A detected surface can lower the headline. | This stays by design (D3): a site with an interface is judged on it. The category weight leaves the sum when no interface exists. |
| 2 | A broken optional surface is never penalised, because only a passed check activates a surface. | A surface is detected from an advertisement (an OpenAPI link, a catalog entry, a server card, a `401` with `WWW-Authenticate` on an interface path), not from a pass. A broken advertised interface then fails inside the Agent interfaces category. |
| 3 | A category without an applicable maximum shows grade F. | Such a category has the state `not_applicable`, with no percentage and no grade. |
| 4 | Only the headline reserves 100 for a perfect result. | One rounding rule for every percentage (headline, category, bonus, profiles): round half away from zero, and 99 when the exact value is below 100. |
| 5 | Binary floats round an exact half down in some cases. | The score is computed from integers: points are integers and weights are integers (35, 35, 15, 15). The implementation compares rational values (numerator and denominator) before it rounds, so an exact half always rounds up. |
| 6 | The checker sets the points, not the methodology version. | The version holds the maximum points of each checkpoint. A checker reports a status and a share (0 to 1). The scoring multiplies the share by the maximum of the version. A checker change can no longer change a weight without a new version. |
| 7 | A score above the maximum is not rejected. | A share outside 0 to 1, or an unknown status, is a contract error. The category becomes unavailable and the headline is incomplete. |
| 8 | The scanner contract applies only to the current version. | Each version declares its expected checkpoint set. Every stored scan validates against the set of its own version. |
| 9 | A failed category shows a maximum of 100. | An unavailable category has no maximum (`null`) and the reason of its failure. |
| 10 | "Stable" profiles count bonus evidence. | Profiles use headline checkpoints only. Bonus evidence never enters a profile. |
| 11 | Experimental evidence gates a stable profile (agentic commerce). | The agentic commerce profile is not part of the version. It returns when a commerce checkpoint reaches the headline. |
| 12 | The profile reads `available: false` only from JSON. | Port detail. The new version has one typed category state: `scored`, `not_applicable` or `unavailable`. |
| 13 | The order of missing-evidence diagnostics is an accident. | Diagnostics sort by category order of the version, then by checkpoint id. |
| 14 | `action_impact/2` ignores completeness. | The impact of an action is null when the headline is unavailable (not measurable or incomplete). |

### Notes of the agent protocol port

The port of the agent protocol checks (pull request 150) lists 12 findings in its "Methodology notes", with a comparison on the 435 recordings. The new version answers the ones that are rules, not port accidents. [S: pull request 150, J]

| Note of the port | Rule of the new version |
|---|---|
| 4.5 passes an OpenAPI document without operations; 4.17 fails the same document. | 4.5 gives partial for a document without operations. |
| 4.4 and 4.20 count one MCP server two times. | 4.4 is bonus and 4.20 is in the headline, so the headline counts the server one time. 4.4 measures the claim, 4.20 the working server. |
| 4.6 has no published standard; any list with one endpoint passes. | 4.6 is retired. |
| 4.18 gives auth points for any non-empty string. | The auth part needs a known scheme or a metadata URL. |
| 4.1 passes the Shopify adapter on a URL signature. | Informational; labelled "adapter present". |
| 4.9 fails every site with forms until it adopts a draft. | 4.9 applies only when the site has WebMCP signals. Informational in any case. |
| 4.7 has a 10-character minimum without a source. | Informational; the minimum stays a hint, not a rule with points. |
| 4.19 tests the first safe GET in byte order. | Same rule; the choice of operation is a documented limitation. |
| 4.20 and 4.25 depend on the response time of the site and the load of the runner (77 of 94 differences in the port comparison are timeouts). | A deadline expiry is "not measured", not fail. The release procedure measures their change rate on an unloaded machine. |
| 4.20 turns the error text of a server into a reason code. | Reason codes come from a fixed list. |
| 4.17 reads unquoted YAML status keys as integers; some malformed values raise. | Port accidents. The new version parses status keys as strings and records a malformed document as a fail with a reason. |

### Readiness profiles

Each profile is part of the version rules: a fixed list of checkpoints, scored as earned points over applicable points with the rounding rule above. A profile is null when no checkpoint of it applies, and unavailable when a category that it reads is unavailable. A blocked site (gate) has no profiles.

| Profile | Checkpoints |
|---|---|
| AI search visibility | Access and discovery, and Readable content (all headline checkpoints of both categories) |
| Browser agent usability | 1.5, 1.2, 3.1, 3.2, 3.12, `ia.semantic-structure`, 3.5, 3.7, and all Interaction checkpoints |
| API and tool readiness | All Agent interfaces checkpoints, plus 1.2 |

The profiles are views. They never change the headline or the grade.

## Grade bands

| Grade | Score | Description |
|---|---|---|
| A | 90 to 100 | Meets the documented conditions, with small gaps at most. |
| B | 75 to 89 | Meets most conditions. |
| C | 60 to 74 | Several gaps. |
| D | 40 to 59 | Fundamental gaps. |
| F | 0 to 39 | Most conditions fail, often because the server HTML holds no content. |
| Not measurable | none | The scanner got a challenge, a block or an error page. |

The cut points are a policy choice. Two facts support them. First, the proposed rules compress the top: 21.9 percent of the scored recordings reach 95 or more, so an A+ band would hold a quarter of the scored sites. Second, the bands are wider than the measurement noise: among recordings that both scans score, 95 percent differ by 0 points between two scans. The average number of failed headline checkpoints per band (A 0.6, B 2.1, C 3.8, D 6.3, F 8.1 in R1) describes the bands, but it is not evidence for the cut points: the score is a function of the failed checkpoints, so any bands separate by that count. [M:S1, M:R2, J]

Score colours: red below 60, orange 60 to 74, green 75 and higher. The colours follow the bands, as today.

## Emerging standards: entry and exit

A checkpoint moves between roles only at a scheduled release, at most two times per year. Each move needs the evidence below, written in the version note.

| Move | Condition |
|---|---|
| informational to bonus | A published specification (any status) and an implementation that a site can deploy. |
| bonus to headline | A published standard or a stable vendor specification, **and** documented use by at least one widely used agent, **and** the reliability rule of the release procedure, **and** the check cannot pass with an empty or false file. |
| any role to retired | The specification expired or was withdrawn more than 6 months ago without a successor, **or** no documented consumer after 12 months as bonus, **or** the check measures the wrong party. |

Promotions apply to new scans only. The bonus percentage shows early adopters without a headline effect.

## Release procedure for a methodology version

1. Write the version note: introduced, revised, retired and moved checkpoints, each with the reason.
2. Run `pnpm methodology-review` on the golden set (recordings under the new rules). Publish the aggregate transition matrix, the rule effect and the band effect, and the score distribution in the version note.
3. Run a test-retest on the golden set on an unloaded machine, with at least 300 pairs where the gate passes in both scans. A headline checkpoint whose change rate has a 95 percent upper bound (Wilson interval) above 5 percent blocks the release or moves to bonus. With 300 pairs, an observed rate of 2 percent has an interval of about 1 to 4.5 percent, so the rule cannot separate smaller rates. In R2, 1.3 (8 of 304, interval 1.3 to 5.1 percent, 5 of the 8 with a timeout) and 4.20 (9 of 304, 1.6 to 5.5 percent, 7 with a timeout) are above the bound; both need their deadline fixes, and a rerun on an unloaded machine, before the release. 2.9 (7 of 304, 1.1 to 4.7 percent) is below it. [M:R2]
4. Store the version on every scan, as today. Never recompute a stored score.
5. Rankings, comparisons and monitoring compare scans of one version only. Monitoring keeps its neutral `methodology_changed` result.
6. A checker correction that changes outcomes is a new version too, with a version note, even when the scoring rules stay the same.

## Impact (simulation on the recordings)

The simulation recomputes every recording with the current rules first. Its own copy of the rules reproduces all 435 recorded results exactly (422 scores and 13 unavailable scores). The TypeScript port of the scoring (`scoreScanWithMethodology` in `packages/scanner`) gives the same 435 results. [M:S1]

It then applies the proposed rules as far as the recorded evidence permits. A merged checkpoint uses the weighted mean of the current outcomes of its sources, not a new checker rule. The 1.2 rule uses the recorded robots.txt and homepage: of the 205 recordings with a path restriction, 50 disallow a page that the homepage links (they stay partial), 129 do not (they pass), and 26 lack one of the two files (they stay partial). [M:S1]

| Measure | Recommended variant |
|---|---|
| Recordings | 435 |
| Scored under both rule sets | 311 |
| Not measurable (gate) | 111 of 435 in the stratified sample; 7.2 percent of production sites fail 1.8 |
| Incomplete (checker failure) | 13 (unchanged) |
| Mean change of the score (scored under both) | +5.6 points (median +4) |
| Sites that lose 5 points or more | 5 |
| Rank correlation old against new (Spearman, scored under both) | 0.928 (bootstrap 95 percent interval 0.903 to 0.945) |
| Grade moves from the new rules alone (new scores, old bands) | 113 up, 10 down |
| Grade moves from the new bands alone (old scores, new bands) | 0 up, 203 down |
| Net grade moves (new scores, new bands) | 39 up, 129 down, 143 same |
| Standard deviation of the score (scored recordings) | 27.4 now, 22 proposed |
| Share of scored recordings at 95 or more | 11.4 percent now, 21.9 percent proposed (19 recordings at 99 or 100) |

The rules raise most scores, and the bands raise the bar. The two effects work in opposite directions, so the net grade moves hide both. The proposal also compresses the top of the distribution: more sites reach 95 or more. That is why the proposal drops A+ (D4). [M:S1, J]

Distribution of the outcomes. The weighted columns post-stratify the sample to the production mix by grade and by the result of 1.8 (P1), so the current column equals production by construction:

| Outcome | Current (recordings) | Current (weighted to production) | Proposal (recordings) | Proposal (weighted to production) |
|---|---|---|---|---|
| A+ | 48 | 9.0% | 0 | 0.0% |
| A | 104 | 29.8% | 131 | 34.0% |
| B | 60 | 23.0% | 100 | 36.1% |
| C | 76 | 24.8% | 30 | 12.3% |
| D | 117 | 10.5% | 12 | 3.0% |
| F | 17 | 0.2% | 38 | 4.9% |
| no score (checker failure) | 13 | 2.6% | 0 | 0.0% |
| not measurable (gate) | 0 | 0.0% | 111 | 7.2% |
| incomplete (checker failure) | 0 | 0.0% | 13 | 2.6% |

Weighted to production, A or B holds 70.0 percent of all sites and 77.7 percent of the sites with a score. The new F band holds 4.9 percent: mostly sites whose server HTML holds no content (3.1 fails), which now also lose the interaction category. Score quantiles of the scored recordings (unweighted): current p10 28, median 70, p90 95; proposal p10 29, median 86, p90 97. [M:S1]

Grade transitions (table version of the heatmap), recordings:

| Current grade | A | B | C | D | F | not measurable | incomplete |
|---|---|---|---|---|---|---|---|
| A+ | 48 | 0 | 0 | 0 | 0 | 0 | 0 |
| A | 71 | 33 | 0 | 0 | 0 | 0 | 0 |
| B | 12 | 40 | 8 | 0 | 0 | 0 | 0 |
| C | 0 | 27 | 22 | 5 | 1 | 21 | 0 |
| D | 0 | 0 | 0 | 7 | 34 | 76 | 0 |
| F | 0 | 0 | 0 | 0 | 3 | 14 | 0 |
| no score | 0 | 0 | 0 | 0 | 0 | 0 | 13 |

![Headline score distribution, current against proposal](methodology-review/score-distribution.svg)

![Recorded sites by current grade and proposed outcome](methodology-review/grade-transitions.svg)

![Mean score change per class of site, by step](methodology-review/change-by-class.svg)

Mean change per class (classes of 5 sites or more; table version of the bar chart). "Sites" counts all recordings in the class. The changes use the sites that both rule sets score. Step 1 removes the five security headers (5.3, 5.4, 5.5, 5.6, 5.9) from the current headline. Step 2 is the rest of the proposal before the gate:

| Class | Sites | Mean change | Step 1: headers leave | Step 2: new categories, points, rules and weights | Grade down | Grade up | Not measurable |
|---|---|---|---|---|---|---|---|
| surfaces: website+api+auth+mcp | 7 | +1.4 | +0.0 | +1.4 | 5 | 0 | 0 |
| agent protocols now: 90 percent or more | 29 | +1.4 | +0.5 | +0.9 | 20 | 0 | 0 |
| surfaces: website+api+mcp | 21 | +1.5 | +0.4 | +1.1 | 15 | 0 | 0 |
| surfaces: website+api | 22 | +1.7 | +1.6 | +0.1 | 11 | 0 | 2 |
| content: weak | 134 | +2.1 | +11.9 | -9.8 | 38 | 0 | 87 |
| security headers: strong | 154 | +2.3 | +0.5 | +1.7 | 80 | 8 | 10 |
| agent protocols now: below 90 percent | 43 | +3.7 | +2.0 | +1.7 | 17 | 2 | 2 |
| surfaces: website+commerce | 11 | +4.1 | +3.3 | +0.8 | 3 | 0 | 0 |
| content: strong | 208 | +4.8 | +3.5 | +1.4 | 81 | 18 | 0 |
| all: all sites | 435 | +5.6 | +5.4 | +0.2 | 129 | 39 | 111 |
| surfaces: website+api+auth | 11 | +5.7 | +2.8 | +2.9 | 4 | 1 | 0 |
| surfaces: website+api+commerce+mcp | 5 | +6.0 | +3.4 | +2.6 | 1 | 1 | 0 |
| surfaces: website+auth+commerce | 6 | +6.0 | +4.2 | +1.8 | 2 | 0 | 0 |
| agent protocols now: not applicable | 363 | +6.3 | +6.5 | -0.1 | 92 | 37 | 109 |
| surfaces: website only | 331 | +6.4 | +6.9 | -0.5 | 84 | 35 | 107 |
| surfaces: website+auth | 15 | +7.5 | +4.0 | +3.5 | 3 | 2 | 2 |
| security headers: weak | 131 | +7.7 | +13.1 | -5.4 | 35 | 16 | 47 |
| security headers: mixed | 140 | +9.1 | +5.9 | +3.2 | 14 | 15 | 54 |
| content: mixed | 93 | +10.2 | +6.6 | +3.6 | 10 | 21 | 24 |

Variants. Each changes one decision or one assumption of the recommendation. "Same grade" and "largest difference" compare with the recommended variant on the sites that both score; the two gate variants therefore agree with it by construction:

| Variant | Mean change | Rank correlation with current | Rank correlation with recommended | Same grade as recommended | Largest score difference |
|---|---|---|---|---|---|
| recommended | +5.6 | 0.928 | 1 | all | 0 |
| D1-B gate caps at 19 | +0.7 | 0.935 | 1 | 311 of 311 | 0 |
| no gate (sensitivity only) | +6.8 | 0.963 | 1 | 311 of 311 | 0 |
| D2-B security hygiene in headline (15%) | +3.1 | 0.967 | 0.945 | 236 of 311 | 15 |
| D3-A agent interfaces as a separate score | +6.1 | 0.911 | 0.973 | 293 of 311 | 14 |
| equal weights (sensitivity only) | +4.9 | 0.903 | 0.979 | 270 of 311 | 12 |
| content-heavy weights (sensitivity only) | +4.1 | 0.946 | 0.987 | 281 of 311 | 14 |
| access-heavy weights (sensitivity only) | +7.1 | 0.897 | 0.985 | 266 of 311 | 14 |
| 1.2 path restrictions stay partial (sensitivity only) | +3.7 | 0.941 | 0.976 | 274 of 311 | 7 |
| D4-B current six bands | +5.6 | 0.928 | 1 | 101 of 311 | 0 |

### What moves, and why

- **Most sites gain a little.** Step 1 (the headers leave) gives +5.4 points on average, +13.1 for sites with weak headers and +0.5 for sites with strong headers. Step 2 adds +0.2 on average, but it moves sites in both directions: the measured 1.2 rule, the corrected 1.1 rule and the lower structured data share raise scores; the interaction rule lowers sites without server-rendered content. [M:S1]
- **Sites with a strong interface gain least.** Sites with Agent Protocols at 90 percent or more today gain +1.4 on average, and 20 of 29 move a grade down, mostly from the band change. [M:S1]
- **Only 5 recorded sites lose 5 points or more.** They already have weak access and content results. [M:S1]
- **Blocked sites leave the ranking.** In R1, 76 of the old D grades, 21 of the old C grades and 14 of the old F grades are blocked sites. [M:S1]

### Sampling variability

The simulation repeats the analysis on 200 random halves of the recordings. Between the two halves of a split, the rank correlation differs by 0.014 (median) and at most 0.076; the mean change differs by 0.5 points (median) and at most 2.3; the share of sites that move a grade down differs by 4.1 percentage points (median) and at most 21.2. In 98.5 percent of the splits both halves agree on the direction of every class shift of 5 points or more. The order of the class shifts correlates 0.733 between halves (median). [M:S1]

This measures sampling noise only. Both halves share the stratified selection, the residential scan origin and every assumption of the simulation. It does not show that the result holds for the production population or for the new scan origin. [J]

### Reliability of the proposal

Over all 434 recording and rescan pairs (R2), the public outcome (a score, or the state of a scan without a score) is identical in 390 pairs under the current rules and in 394 pairs under the proposal. The proposal moves 25 pairs between a score and "not measurable", because 1.8 changed between the two scans; among the pairs that both scans score, 280 of 293 scores are identical. The proposed retry of 1.8 is not measured. [M:R2]

### What the simulation cannot show

| Rule | Why not | Expected direction |
|---|---|---|
| 1.2 for the 26 recordings without robots.txt or homepage evidence | One of the two files is missing in the recording. They keep the current partial. | Raises some of them. |
| 1.1 for a 2xx challenge on `/robots.txt` | The proposed reason `robots_txt_not_a_policy` is new. These 12 recordings keep their current fail. | No change. |
| 1.3 deadline as skip, 1.13 retry, 1.8 retry | Needs new probes. | Fewer false fails. |
| Surface detection from advertisements | Needs the advertisement evidence of each surface. In R1 the REST surface equals the current `api` surface for all 72 sites, so the 4.5 change has no simulated effect. | Adds interface checks to some sites with a broken interface. |
| 4.4, 4.20, 4.21 discovery paths | Needs new requests. | Raises sites that follow the final MCP extension or ARD v0.91. |
| Partial points of `ia.site-identity-schema` | The simulation uses the weighted mean of 2.1 and 2.2. The proposed rule gives half the points for JSON-LD without an identity node. | Small. |
| Scan origin and parser of the new stack | Not in the recordings. 1.8 fails on 26 percent of the scored recordings from a residential origin and on 7.2 percent of production sites from Fly.io. | Changes the share of "not measurable" sites. |


## Consequences

### Public data contract

- The v3 report keeps its shape for scans under `2026-10-30` and older. New scans need new category ids, a `not_measurable` status, a null score with a reason, a category state (`scored`, `not_applicable`, `unavailable`) and the hygiene panel. That is a breaking change for clients that read `categories[].category` or expect a score. The recommendation is a contract version 4 for scans under the new methodology, with v3 frozen for historical scans. [J]
- `GET /api/v2/methodology/:version/scoring` returns the new categories, weights, bands and gate rule for the new version. Old versions keep their documents.
- `priv/static/openapi.json` (or the `HttpApi` definition in the new stack): add the v4 report schema, the status enum value, the category state and the new category ids. The oasdiff check reports the v4 additions as non-breaking, because v3 stays.
- `docs/features/agent-data-contract.md`: describe `contract_version` 4.0, the gate status, the retired and merged ids, and `replaced_by`.
- MCP and A2A tools that return reports use the same projection, so they change with the report builder.

### Stored history

Old scans keep their methodology version, score, grade and checkpoint outcomes. The catalog keeps every retired id with `lifecycle.retired` and `replaced_by`, so old reports still resolve. The D1 conversion (d1-data-conversion.md) copies the version per scan; it needs no change. [J]

### Public pages and copy

- Rankings: only scans under the new version (D5). Not measurable sites appear in a separate list without a rank.
- Methodology page: the promise, the four categories, the gate, the five bands and the roles.
- Checkpoint pages: new pages for the merged ids; the retired pages show the replacement.
- Readiness badge: the badge shows "not measurable" for a blocked site and has no A+ (D4).
- Blog and home copy: the claim tests (`test/isagentready/scanning/public_claims_contract_test.exs`, `methodology_docs_contract_test.exs`) assert the five category labels, the counts per category, the phrase "measured stable-core coverage" and the retirement notes. They need new expected values. The bounded claims ("do not predict agent task success") stay true and stay.
- Copy about security headers as agent trust signals must go (the claim test "Home security copy does not publish a required agent trust layer" already points that way).

### Implementation work per checker (TypeScript stack)

| Area | Work |
|---|---|
| Scoring and methodology | A new version with `defineMethodology` (`packages/scanner/src/methodology-registry.ts`): roles, categories, points, applicability, gate, the interaction rule, bands, profiles and the arithmetic rules above. The version owns the points (rule 6). |
| Discovery checker | 1.1 rule (4xx pass, 5xx fail, `robots_txt_not_a_policy`, media type partial). 1.2 path rule with homepage links. 1.3 deadline as skip. 1.8 one retry. 1.13 one retry. 1.10 moves to usage preferences. Retire 1.11, 1.12. 1.14 to informational. |
| Structured data checker | Merged site identity rule. 2.9 deadline. Point changes. |
| Semantics checker | Merged semantic structure rule. Point changes. Split into content and interaction categories. |
| Agent protocol checker | Surface detection from advertisements. 4.4 discovery through the AI catalog and `/server-card`, no `api` surface. 4.5 REST applicability and partial for a document without operations. 4.18 auth rule. 4.20 deadline as "not measured" and fixed reason codes. 4.9 applicability. 4.16 AP2 location. 4.20 skip and discovery order. 4.21 two paths. 4.29 skip. Retire 4.6. WebMCP labels. |
| Security checker | Merged auth metadata rule and applicability. HTTPS and headers to the hygiene panel. |
| Training exposure | Rename to AI usage preferences. Add te.6 and te.7. Retire te.1 and te.5. |
| Scanner identity | Web Bot Auth signatures for the scan requests. |
| Report and API | Contract v4, status, category state, hygiene panel, bands. |
| Tests and tools | Port the claim tests. Add `pnpm methodology-review` and the test-retest run to the release procedure. |
