# Rankings and compare pages

Status: in production. First version: 2026-12-02. "Phoenix", "Elixir" and "Oban" name the former application and its parts. Its files (for example `lib/isagentready/...` and `*.exs`) are not in this repository.

This document describes the public rankings pages and the compare page on the TypeScript stack: the states, the data path, the queries and their measured cost, the limits, the cache rules, the deliberate differences from Phoenix, and what these pages need at the switch to the next methodology.

Labels: "measured" is a number from a script run. "Inferred" follows from measured numbers. "Guess" has no measurement.

## Routes

| Path | Phoenix | Route file |
| --- | --- | --- |
| `/:locale/rankings` | `RankingsLive` | `apps/web/src/routes/$locale/rankings/index.tsx` |
| `/:locale/rankings/:industry` | `RankingsLive` | `apps/web/src/routes/$locale/rankings/$industry.tsx` |
| `/:locale/rankings/not-measurable`, `/incomplete`, `/historical` | none (new): the websites without a rank, one list per group | `apps/web/src/routes/$locale/rankings/$industry.tsx` |
| `/:locale/compare` | `CompareLive` | `apps/web/src/routes/$locale/compare/index.tsx` |
| `/:locale/compare/:a` | `CompareLive` | `apps/web/src/routes/$locale/compare/$domainA/index.tsx` |
| `/:locale/compare/:a/:b` (GET and POST) | `CompareLive` | `apps/web/src/routes/$locale/compare/$domainA/$domainB.tsx` |
| `/favicon/:domain` | `FaviconController.show` | `apps/web/src/routes/favicon/$domain.ts` forwards to the API Worker |

## Data path

```
browser ──GET──▶ web Worker (TanStack Start)
                   │ route loader → server function
                   │ (apps/web/src/server/rankings-page.ts, compare-page.ts)
                   ▼ service binding API
                 API Worker
                   GET /pages/{locale}/rankings[/{industry}]   apps/api/src/pages/rankingsRoute.ts
                   GET /pages/{locale}/compare?a=&b=            apps/api/src/pages/compareRoute.ts
                   │ one D1 batch (Rankings.pageView), or two scan rows and two R2 documents
                   ▼
                 view model (packages/rankings-page) as JSON
```

- The API Worker builds a view model (`packages/rankings-page/src/model.ts`, `compare-model.ts`). The view holds every number, label, category, grade band and order. The page derives none of them.
- The web Worker decodes the view with the schema on the server (`apps/web/src/server/page-views.ts`), translates the labels of the rankings view and renders the page. The browser bundle imports no Effect: the components import the types of the view only, and `packages/rankings-page/src/params.ts` (the links) imports no Effect. A lint rule enforces it.
- The web Worker requests rankings and compare data through its API binding. The API Worker requires the shared secret on `/pages/*`. A request without the secret receives HTTP 404.
- The rankings labels are English Gettext msgids, and the web server translates them (`localizeView`). The API Worker cannot load the Paraglide runtime: the runtime reads `import.meta.env` at load time, and Alchemy loads the Worker modules in Node. The compare view needs translated checkpoint details, so the API Worker uses the report builder of the scan reports (`apps/api/src/reports/builder.ts`), which reads the converted catalogs through `@isagentready/i18n/catalog-lookup`.

## States

### Rankings

| State | Status | What the page shows |
| --- | --- | --- |
| Default list | 200 | Result-set switch, filter toolbar (search, industry select, grade select on one row; below 1024 px a "Filters" button opens the selects, the sort select and the category pills), the rebuild notice as one line when the stage turns it on, 25 rows in one table with sortable column headers, pager, collapsed industry directory |
| Each sort (`score_desc`, `score_asc`, `domain`, `newest`) | 200 | The same list in the order of the sort |
| Grade filter (`high`, `mid`, `low`) | 200 | The websites in the score band of the filter |
| Category view (`category=<slug>`) | 200 | The list by the percentage of the category; the category of each row is highlighted |
| Industry (`/rankings/<slug>`) | 200 | The list and the statistics of the industry |
| Search | 200 | The matching websites; `noindex, follow` |
| Page `n` | 200 | Rows `25(n-1)+1` to `25n`; canonical `?page=n` |
| Empty list (no ranked website) | 200 | "No rankings yet" with the scan button |
| Filter without a result | 200 | "No websites match these filters" with a link to the full list |
| Page after the last page, or after page 400 | 200 | "No more pages" empty state with a link to page 1; `noindex, follow` |
| Unknown industry | 200 | "No rankings found for this industry" empty state with a link to all websites; `noindex, follow` |
| Invalid parameter (`page=abc`, `sort=x`, unknown category or grade) | 200 | The default value; the controls show the default |
| A parameter over 400 characters | 307 | The router redirects to the bounded value |
| API Worker unavailable | 503 | "Could not load rankings"; `noindex`; not cached |

### Compare

| State | Status | What the page shows |
| --- | --- | --- |
| No site (`/compare`) | 200 | The GET form with two fields |
| One site (`/compare/:a`) | 200 | The form with the normalized first domain |
| Form sent with an invalid or a repeated domain | 200 | The form with the error of each field; `noindex, follow` |
| Form sent with two valid domains | 302 | To `/compare/:a/:b` with the normalized domains |
| Two sites, a scan is missing, failed or canceled | 200 | The status of each side and a POST form "Start the scans"; `noindex, follow` |
| Two sites, a scan waits or runs | 200 | The status of each side; the view loads again every 5 seconds (in place with JavaScript, a `<noscript>` refresh without) |
| The scan API refused a start | 200 | The notice of Phoenix: the scan limit with the wait in minutes, or "Could not start scan" |
| The API Worker cannot load the view | 503 | "Error"; `noindex`; not cached |
| Two completed scans of one methodology version | 200 | Verdict, gauges, stage strips, profiles, categories with paired checkpoints. Only a stored comparison of a methodology before 2027-01 has the "Categories / Radar" switch. |
| Two completed scans of different methodology versions | 200 | "Profile scores are not directly comparable" with both versions; no numeric comparison |
| A methodology version or detailed evidence is unavailable | 200 | The notice of the reason; no numeric comparison |
| A site does not exist | 200 | "Not scanned yet" for that side and the start form |
| POST from another site | 403 | Plain text |
| POST from this site | 303 | Back to the GET page |
| webmcpaudit.com, GET and POST | 302 | To the compare page of isagentready.com, as Phoenix; a POST starts no scan |

The maximum number of sites is two, as in Phoenix. A comparison of more sites is a new route, which needs a decision of the owner.

## Queries and measured cost

D1 bills rows read. A `count(*)` or a sort without an index reads every ranked website. Migration `0011_rankings_read_model.sql` adds projections that triggers on `websites` keep in the same statement:

| Projection | Content | Serves |
| --- | --- | --- |
| `ranking_score_counts` | Ranked websites per industry (`''` for all) and score | Totals, statistics, grade filter: at most 101 rows per scope |
| `ranked_category_scores` | The category percentages of the ranked scan of each website, with the sort keys | The category sort, with and without the industry filter |
| `website_trigrams`, `trigram_counts` | The distinct three-character pieces of each domain, and the websites per piece | Search of three or more characters |
| Six indexes on `websites` | `score_asc`, `domain`, and each sort with the industry | Every sort with and without the industry filter |

`packages/db/conversion/verify.sql` computes each projection again (checks `ranking_score_counts`, `ranked_category_scores`, `ranked_scans_have_every_category`, `domain_trigrams`). `packages/db/conversion/rebuild_projections.sql` computes them after a load without triggers; the replay seed runs it. The data conversion runs `rebuild_projections.sql` after the rows and the triggers, because the fill statements of 0011 run with the schema, before the rows.

One rankings view is one D1 batch (`Rankings.pageView` in `packages/db/src/Rankings.ts`, statements in `RankingsPageSql.ts`):

1. `scoreCounts`: the rows of `ranking_score_counts` of the scope.
2. `rows`: the page of websites from the sort index, then for each of the 25 websites its scan row, its category rows and the 4 most important checkpoints of each category (JSON in one column).
3. `searchTotal`: only with a search.
4. `topDomains`: only on `/rankings`, the 10 domains of the `ItemList`.

Three more statements give the numbers around the lists. Their cost is inferred from the index that they read, not measured:

- `Rankings.listSizes` runs beside each rankings view and each view of the websites without a rank. It reads at most 101 rows per industry from `ranking_score_counts`, and one index entry per website without a rank.
- `Rankings.rankOf` runs two times for a comparison. It reads the score counts and the ranked websites with the same score. A compared scan that is not the ranked scan has no place.
- `Rankings.countRanked` gives the size of the ranked list on a page of websites without a rank.

The new keys of the view models are optional. A web Worker of this version also reads a view of an older API Worker, and then leaves out the counts, the industry line, the scan days and the place.

### Method

- Data: `packages/db/queries/fill.sql` at the production row counts (5 336 websites, 5 137 ranked, 15 374 scans, 72 995 category rows, 825 177 checkpoint rows), then migrations 0003 to 0011.
- Engine: local D1 in workerd through Miniflare 4.20260409 (`env.DB.prepare().all()`, which gives `meta.rows_read`). The statements are the output of `pageStatements` for each state.
- Five runs. Rows read are equal in every run. The time is the median of `meta.duration` in milliseconds, with the minimum and the maximum. The machine is shared: load average 43 to 56 during the runs, so the times are upper bounds.

### Results (measured)

| State | Statement | Rows | Rows read | ms median (min to max) |
| --- | --- | --- | --- | --- |
| Every state | `scoreCounts` | 101 | 101 to 102 | 0 (0 to 2) |
| Default (`score_desc`, page 1) | `rows` | 25 | 3 201 | 2 (0 to 43) |
| Page 2 | `rows` | 25 | 3 224 | 2 (1 to 18) |
| Page 100 | `rows` | 25 | 5 678 | 4 (1 to 25) |
| Page 206 (last) | `rows` | 12 | 6 661 | 3 (1 to 7) |
| Page after the end | `rows` | 0 | 5 138 | 1 (1 to 10) |
| `score_asc`, `domain`, `newest` | `rows` | 25 | 3 199 to 3 203 | 1 (0 to 8) |
| Grade `high` or `mid` | `rows` | 25 | 3 201 | 1 (0 to 6) |
| Grade `low` with `newest` | `rows` | 25 | 7 245 | 2 (2 to 4) |
| Grade `mid` with `domain` | `rows` | 25 | 6 227 | 2 (1 to 3) |
| Industry, each sort, with a grade | `rows` | 25 | 3 197 to 3 203 | 1 (0 to 5) |
| Category | `rows` | 25 | 3 226 | 1 (1 to 7) |
| Category, page 100 | `rows` | 25 | 8 178 | 2 (1 to 16) |
| Category with industry or grade | `rows` | 25 | 3 226 to 3 255 | 1 (1 to 4) |
| Search `site123` (11 matches) | `searchTotal` + `rows` | 1 + 11 | 48 + 1 455 | 0 + 1 |
| Search `site1` (1 111 matches) | `searchTotal` + `rows` | 1 + 25 | 2 232 + 6 517 | 0 + 1 |
| Search `.example` (every website) | `searchTotal` + `rows` | 1 + 25 | 10 691 + 19 004 | 2 + 4 |
| Search `si` (two characters, prefix) | `searchTotal` + `rows` | 1 + 25 | 5 137 + 13 450 | 1 + 2 |
| Search without a match | `searchTotal` + `rows` | 1 + 0 | 4 + 6 | 0 + 0 |
| Hostile search (`%_\' or 1=1 --`) | `searchTotal` + `rows` | 1 + 0 | 24 + 26 | 0 + 0 |
| `/rankings` | `topDomains` | 10 | 10 | 0 (0 to 0) |

For comparison, the statements of `Rankings.summaries`, `stats` and `categoriesByScan` (the port of the Phoenix queries) read 5 137 rows for the total, 5 137 for the statistics and 15 411 for a category sort page, and the window function of the checkpoint highlights read about 19 000 rows for 25 rows (measured on the same data). A default view read about 29 000 rows; it now reads about 3 300.

What limits the numbers:

- About 3 100 of the 3 300 rows of a default view are the checkpoints of the 25 rows: the highlights read every checkpoint of each category to choose 4. The cost depends on the page size, not on the table. A stored top 4 per category at completion would bring a view under 300 rows (inferred); it needs a column or a table that the completion batch writes.
- A deeper page reads the rows before it in the sort index: 25 per page. `MAX_PAGE` (400) bounds it at 10 000 rows (inferred from the linear cost: page 206 reads 6 661).
- A grade filter on a sort that is not by score reads the sort index until 25 rows match: at most the size of the industry or of all ranked websites, in the measured cases 6 227 and 7 245.
- A search reads the websites of its rarest trigram, then checks each domain. Its cost grows with the number of websites that contain the rarest trigram, not with the table. The synthetic domains all share `site`, so `site1` is a bad case. A search of one or two characters reads the domains that start with it.

### Compare

The compare view reads two scan rows (`Scanning.latestScanByDomain`, index `websites_domain_index` and `scans_website_id_inserted_at_index`: two rows each) and, for two completed scans, two R2 documents. No statement grows with the table (inferred from the access path; the proof of `08_compare.sql` in [d1-data-model.md](d1-data-model.md#proof) shows the plan).

## Limits

| Value | Limit | Where |
| --- | --- | --- |
| Rows per page | 25 | `PAGE_SIZE` |
| Last page | 400 (10 000 rows) | `MAX_PAGE`; a later page renders an empty state (`noindex, follow`) |
| Raw query value | 400 characters | `MAX_RAW_LENGTH`; the router redirects to the bounded URL |
| Search | 100 characters after normalization | `MAX_SEARCH_LENGTH` |
| Industry path segment | 40 characters before the API call | `rankings-request.ts` |
| Compare domain input | 2 048 characters (the URL limit of the scan API) | `compare-request.ts`, `compareRoute.ts` |
| Checkpoint detail on the compare page | 2 000 characters | `MAX_DETAIL_LENGTH` |
| Bot protection provider name | 80 characters | `compare-build.ts` |

Untrusted text:

- Domains, checkpoint details and provider names come from scanned sites. React renders them as text. A row shows its domain with each control, format or invisible character (also a right-to-left override) as U+FFFD, so a stored spoofed name cannot show reversed; the link and the structured data keep the stored domain. The JSON-LD writer escapes `<`, `>`, `&`, `/`, U+2028 and U+2029.
- The search removes control, format and invisible characters, which includes right-to-left overrides, then takes lower case and NFC. A domain never holds these characters, so no match changes.
- Every value from a request is a bound parameter. The SQL text holds only column names from closed lists. `%`, `_` and `\` in a search match only themselves.
- A row links to `/:locale/scan/<encoded domain>`. The structured data links `https://<domain>` for a stored domain, as Phoenix.
- The POST of the compare page accepts a request with `Sec-Fetch-Site: same-origin`, or without that header an `Origin` of the same site. A cross-site form cannot start scans in the name of a visitor.

## Cache rules

| Page | `cache-control` | What makes a cached copy stale |
| --- | --- | --- |
| `/:locale/rankings`, `/:locale/rankings/:industry`, status 200 | `private, max-age=300` | A scan completion, a deleted website or a changed industry changes the projections at once. The browser shows the old view for at most 5 minutes. |
| A 404 or a 503 of these paths, and `/:locale/compare...` | `max-age=0, private, must-revalidate` | A new scan of either domain. A pending view loads again every 5 seconds. |
| `GET /pages/*` of the API Worker | `no-store` | Not cached. |

The HTML holds a CSP nonce for each request, so a shared cache cannot keep the pages. A shared cache of the view model (the Cache API of the API Worker, keyed by the `/pages` URL, 60 seconds) would cut the D1 reads of repeated views; it is not built (see [Follow-up](#follow-up)).

## Accessibility

- Every filter, sort, category and page is a native control: a link, a `<select>`, a search field or a button. Each works with the keyboard and has a visible focus ring from the design system.
- The rows are one `<table>` (`RankingTable` in `packages/ui/src/features/ranking-table.tsx`) with the caption "Ranked websites". Each column header is a `<th scope="col">`. The rank is a column, so the position stays correct on each page.
- A sortable column header is a link to the URL that the sort select or the category pill gave before (`apps/web/src/pages/rankings-table.ts`). The sorted column has `aria-sort`; only one column has it. The score header turns the order around on a second click. The query orders by a category when the view has one, so a category header is the active sort there, and the other headers remove the category.
- Below 1024 px the table shows the rank, the website, the score and the grade. A button in each row (`aria-expanded`, `aria-controls`) opens the category scores and the scan date of that row. The "Filters" panel keeps the sort select and the category pills there, so each sort stays available.
- The active industry and the active category pill are links with `aria-current="page"`. The grade filter and the sort select (below 1024 px) are `<select>` elements with a name, so assistive technology reads the active value.
- The scan date shows the UTC day (`7 Dec 2026`, `7 dec 2026`). The server and the browser format the same text, so the hydration matches.
- The result count has `role="status"`, so a screen reader announces the new count after a search.
- Focus: a change in the filter form keeps the focus in the form (WCAG 3.2.2). A link (category, industry, page, "Show all websites") moves the focus to the results region (`tabIndex=-1`). The first render keeps the focus at the top. Without JavaScript, each change is a page load, and the skip link of the shell leads to the content.
- After each resolved navigation, the controls show the parameters of the shown view, also after the back button. The sync does not wait for a change of the parameters: when the back button overtakes a select change, the router shows the same view again, and the select leaves the value of the cancelled change.
- The search field keeps its text only while a search waits for its pause. After the back button, the field shows the search of the view, also when the focus is in the field.
- A select change before the hydration has no handler. The first effect of the form applies such a change, so the list and the form agree. It replaces the history entry, because a browser can also restore a form value on a reload. While the chosen view loads, the select keeps the choice.
- Compare: the field labels are visible to assistive technology (`sr-only` labels, as Phoenix), a field error belongs to its field, the checkpoints of a category open in a `<details>` element, the tabs of the results are a tablist, and the status of running scans is in a polite live region. With JavaScript, the status updates in place; the 5-second refresh exists only in `<noscript>` (WCAG 2.2.1).
- The status of a checkpoint is in the text (a hidden word before the score), not only in the color and the icon.

## Browser bundle (measured)

Production build (`node apps/web/scripts/build-check.ts`), client chunks:

| Chunk | Size | gzip |
| --- | --- | --- |
| Entry (`index`), shared by every page | 373.01 kB | 112.26 kB |
| Rankings components (`rankings-page`), lazy | 21.97 kB | 6.79 kB |
| Compare components (`compare-page`), lazy | 27.74 kB | 8.12 kB |
| Route chunks of the five routes | 0.23 to 0.30 kB each | 0.19 to 0.23 kB |
| Segmented gauge renderer, lazy after the mount | 5.75 kB | 2.47 kB |
| Comparison radar renderer, lazy after the mount (older comparisons only) | 3.59 kB | 1.70 kB |

The client bundle holds no Effect code (no `effect/Schema`, `TaggedError` or `FiberRef` in any client chunk, measured with a text search of `dist/client`). Before the split of the route modules, the page components were in the entry chunk: 418.05 kB, 122.91 kB gzip.

## Proof of equal pages

This section is the record of the comparison of 2026-12-02. The statuses changed later: a page after the last page and an unknown industry now answer 200 with `noindex, follow` (see "States"). The Elixir seed script and the `tools/etl` export are not in this repository.

Method: `rankings-seed.exs` gives Phoenix the same rows as the seed migration of the stack lane (`test/stack/support/rankingsSeed.ts`): equal ids, times, scores, industries, categories and checkpoints. `node apps/web/scripts/compare-phoenix.ts <phoenix> <worker> <out> --rankings --screenshots` compares 50 states (25 per locale). The `tools/etl` export failed on this base (`site_audit_runs.crawl_state: D1 column without a source or a rule`), so the seeds give both sides the data instead.

Results (measured, load average 30 to 35):

| Aspect | Differences | Cause |
| --- | --- | --- |
| Status | 6 | Deliberate: 404 after the last page (`page=4`, `news?page=2`) and for an unknown industry (Phoenix 302) |
| `cache-control` | 40 | Deliberate: 5 minutes for a 200 of the rankings pages; Phoenix had 30 minutes on `/rankings` and none on an industry page |
| Visible text, headings, links | 40 to 42 each | Phoenix renders the rows only after the LiveView connects; its server HTML holds the loading skeleton. The Worker renders the rows, the statistics and the pager on the server. The compare form has a search button and the filtered state its own text |
| Title, meta, JSON-LD, head links | 6 to 22 | The 404 pages above; the `noindex` of a search and of the compare form with errors |
| Screenshots | 192 comparisons; median 4.7 % of the pixels differ, at most 17.4 % | The Phoenix capture shows the loading skeleton of the list. In the header and the filters, the differences are the search button and the category pills (links in place of a radio group) |

The comparison state of two completed scans has no equal-data proof: the conversion of R2 documents for synthetic scans has no tool. The stack lane tests that state with two real scans of fixture sites (`test/stack/pages.test.ts`), and `apps/api/test/compare-build.test.ts` tests the view model against the comparison rules.

## Deliberate differences from Elixir

| Phoenix | TypeScript | Reason |
| --- | --- | --- |
| Filters, sort, search and pages are LiveView events | Links and a GET form; JavaScript only speeds them up | Every state works without JavaScript |
| A filter change makes a history step (`push_patch`) | The same for a select and a link; a search replaces the step while the visitor types | No history step per pause in typing |
| Category filter: a radio group of buttons | A list of links with `aria-current` | A link works without JavaScript and tells assistive technology which filter is active |
| A page after the end shows "No rankings yet" with status 200 | "No more pages" empty state with a link to page 1 and `noindex, follow` | Tells the visitor what happened and keeps crawlers from indexing empty pages |
| Page limit 10 000 | 400 | The offset bounds the rows read: at most 10 000 rows |
| An unknown industry redirects to `/rankings` (302) | "No rankings found for this industry" empty state with a link to all websites and `noindex, follow` | Explains that the industry has no ranked sites without a silent redirect or an error page |
| A filtered list without a result says "No websites have been scanned yet" | "No websites match these filters" with a link to the full list | The Phoenix text is false for a filtered list |
| The industry heading shows the stored English name | The translated name | The title and the description of Phoenix already use the translated name |
| An unknown sort, category or grade sorts by score, but the controls show the unknown value | The controls and the links show the default | The controls show what the list shows |
| A search of one or two characters matches anywhere in the domain | It matches the start of the domain | A substring match of one character needs a scan of the table. Three or more characters match anywhere, as Phoenix |
| A search view is indexed | `noindex, follow` | Any visitor can create a search URL with any text |
| `/rankings` is cached for 30 minutes, an industry page is not | Both 5 minutes | Without a live update, 30 minutes shows old rows for too long |
| The compare page starts the scans when the LiveView connects | A POST form starts them; a GET never starts a scan | A crawler or a link preview must not start scans. Without JavaScript, the page loads again every 5 seconds |
| The checkpoints of a category open with a JavaScript class toggle | A `<details>` element | Works without JavaScript and tells assistive technology the state |
| The `domain` sort uses the collation of PostgreSQL (`en_US.utf-8`) | Code-point order | A decision of the data model ([d1-data-model.md](d1-data-model.md), "Text order of `domain`"): D1 has no ICU collation. For example `<script>…` comes before `aaa…` |
| Highlighted checkpoints show the stored name at scan time, in English | The name of the checkpoint catalog, in the locale | D1 keeps no name column. A checkpoint id that the catalog does not hold (the retired 5.2 and 5.8) shows its id; see [Follow-up](#follow-up) |
| A failed load shows an alert after the LiveView connects | Status 503, `noindex`, not cached | A crawler retries the page and keeps no copy of the error |
| The swap is a LiveView event | A link to `/compare/:b/:a` | Works without JavaScript |
| A malformed compare URL shows the form with status 200 and is indexed | The same, with `noindex, follow` | The page has no content of its own |
| The scanning state shows the queue position and live progress steps | The status of each side | The live progress needs the WebSocket client of the scan page; see [Follow-up](#follow-up) |

## Rankings under methodology 2027-01

Migration `0013` selects the latest completed scan of each website. The rankings include a site only if that scan has a current headline score.
A pending scan keeps the previous result visible.

Migration `0015` stores the outcome, reason, category percentages and checkpoint highlights in `scans.ranking_headline`.
The completion writes these fields with projection version 3. Historical scans keep their original scores and grades.
A site enters the current rankings after the backfill verifies its scored headline. Until then, its badge displays "score unavailable".
The scheduled backfill reads stored reports for earlier completions under `2027-01`. It retries unavailable documents.

The category tabs use the four headline categories. A tab includes only sites with a percentage for that category.
For a category request without a search, D1 reads the count for the selected industry and score range from `ranking_category_counts`.
The composite primary key bounds each count to 101 score buckets. The rankings pages use the current grade and color bands.

The paths `/rankings/not-measurable`, `/rankings/incomplete` and `/rankings/historical` each read one page from `unranked_results`.
Each entry links to the scan that produced it. The list reads no report documents.
The readiness badge also uses the latest completed result.

Compare shows the outcome for each site. A comparison of 2027-01 shows the category cards and no radar: four categories give a diamond, and a site without Agent interfaces gives a triangle (decision of the owner, 2026-12-04). A stored comparison of an older methodology keeps the "Categories / Radar" switch; its radar needs at least three categories with a score on both sides.

## Home page

The home page shows the statistics of all ranked websites and the six best websites (`apps/web/src/slots/home-rankings.tsx`) in two or three columns. A phone shows three websites. The hero shows the four latest public results from the small breakpoint up.

- `GET /pages/{locale}/home` of the API Worker gives `HomeView`: the statistics, the headline categories, the grade bands and six rows. It runs `Rankings.pageView` with a page size of 6 and no top list. It reads the score counts (at most 102 rows) and the rows of 6 websites with their highlights (inferred from the measured cost of 25 rows: about 780 rows read).
- `HomeView.activity` comes from `Rankings.homeActivity`. It holds the latest public results, the number of scanned websites, their growth in the last twelve weeks and the ranked websites per grade. The latest results read an index. The growth reads one row per website, because `websites.inserted_at` has no index. The key is optional: with an older API Worker, the page omits the charts and the latest results.
- The route loader waits for the data on the server, so the first HTML holds the values. Phoenix showed skeletons until the LiveView connected. A client navigation to the home page gets a promise and shows the skeletons until it resolves.
- The statistic cards hold the final value in the server HTML and have no count animation.
- An empty D1 gives "0" and "0/100" in the cards and the "No rankings yet" state with the scan button. A failed API call, or a failed request of a client navigation, gives the two alerts of `HomeLive` ("Could not load stats", "Could not load rankings"). The page keeps the status 200, because its other content does not depend on the data.

## Categories, result sets and rows

- `headlineCategoryStyles` in `packages/ui/src/lib/helpers.tsx` is the one table that gives each category of methodology 2027-01 its color tone and its own icon. The rankings rows, the home rows and the compare page read it through `categoryIcon`, `categoryBarBg` and `categoryTone`. Interaction has the cursor icon; it no longer uses the icon of AI Search Signals.
- Each row shows one column for each headline category, in the order of the tabs. A category that does not apply to the site (Agent interfaces without an advertised interface) gets a dash with "Not applicable" for assistive technology, so the columns of all rows align.
- The domains show in lower case, as the report shows them.
- The switch between the result sets (ranked websites, not measurable, incomplete, earlier methodology) is a `PillNav` with the `segmented` variant, below the heading and above the filters. It looks different from the industry filter. From 640 px up it wraps, so each set is visible. On a phone it is one row that scrolls, with a fade at the right edge, so the list starts higher; the row scrolls the active set into view. The active set is raised and has `aria-current="page"`. On an industry page, "Ranked websites" is the current set, but its link leads to all industries, so it has `aria-current="true"`.
- The rebuild notice (`RANKINGS_REBUILD_NOTICE`) is one line above the result count, on the ranked list and on the lists without a rank. Below 1280 px it shows only its first sentence. The full Dutch text needs about 1000 px of width.
- The filter form has no visible submit button, as in Phoenix. With JavaScript, each control applies itself. A page without JavaScript shows a "Search" button in `<noscript>`, because there a select change does not send the form.
- The compare verdict shows the trophy of the leader (green when the first site leads, red when the second site leads, an equals sign for a tie) and the difference in points, as `verdict_icon/2` and `verdict_description/5` of `CompareLive`.

## Follow-up

- Live progress on the compare page: the scan progress WebSocket client (`packages/scan-progress`) can update the pending state without the 5-second reload. The scan page unit builds the progress view; the compare page can reuse it.
- A shared cache of the view model in the API Worker.
- The home page slot `checkpoint-aggregate.tsx` belongs to this unit and is not built yet.
- The scans start through the public scan API, so the API quota applies, not the browser quota of Phoenix (`{:browser, session, ip}`).
- Checkpoint names of retired ids: the data conversion can list the checkpoint ids of the ranked scans that the catalog does not hold, and the catalog (or a small table) can give them a name. The production count is not known: 89 ids in production against 84 legacy ids in the catalog (inferred from d1-data-model.md and `priv/methodology`).
