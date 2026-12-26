# Page scans

Status: built behind the flag `PAGE_SCANS_ENABLED`, which is off by default. Page scans are not available to the public. Date of the design: 2026-12-22. Issue: #34.

This document describes the design of a page scan. A page scan is a scan of one URL with a path, for example a documentation section of a site.

The REST endpoints, the MCP tools, the page and the forms of the web app exist behind the flag. The CLI, the npm package and the public page score do not exist yet. The flag stays off in production until the design is final. Two parts are proposals, and they are not final until the maintainer agrees:

- the scope of each checkpoint (section "Checkpoint scopes");
- the page score rule (section "The page score").

Both are statements of the methodology.

Labels: "Checked" means that the statement was read in the source of the commit that this document names. "Inferred" follows from checked facts. "Guess" has no measurement. "Proposal" is a design choice of this document.

## Summary

Page scans are a second, separate scan stream. They do not use the `scans` table.

- A page scan reads one URL with a path. It runs only the checkpoints that judge that page. It gives a page score from 0 to 100, without a letter grade.
- A site scan does not change. The site grade, the rankings, the badge, monitoring and the benchmarks read `scans` and the `websites` row of a domain. A page scan writes to neither, so it cannot change those results. This is a property of the structure, not of a filter.
- A preview deployment gets its full result from the local scan tool (`pnpm scan`) in a CI job. The hosted service also accepts a page scan of a preview host. It does not rank it.

## Facts about the current code

Checked on `main` at commit `67dac1f`.

| # | Fact | Source |
| --- | --- | --- |
| 1 | `scanTarget` keeps only the scheme and the host. It also drops the port, the query and leading `www.` labels. | `apps/api/src/scans/target.ts` |
| 2 | The `websites` table keeps one row for each domain (unique `domain`, unique `url`). | `packages/db/migrations/0001_initial.sql` |
| 3 | The cooldown key is the website. The cooldown is 1 hour (`SCAN_COOLDOWN_MS`). | `packages/db/src/Scanning.ts` |
| 4 | A website has at most one active scan (`scans_website_id_active_unique`). | `packages/db/migrations/0001_initial.sql` |
| 5 | The workflow scans the URL of the website row, not a URL of the scan. | `apps/api/src/scans/pipeline.ts` |
| 6 | The scanner can score the URL that it gets. Nothing in `packages/scanner` or `apps/scan-runner` removes a path. | `apps/scan-runner/src/scan/runner.ts`, `packages/scanner/src/scanner.ts` |
| 7 | Each probe URL of an origin checkpoint starts from the origin (`extractBaseUrl`). Some checkpoints assume that the scanned page is the home page, and some origin checkpoints also read the home page. See "Checkpoint scopes" and "What the scanner changes for a page". | `packages/scanner/src/helpers.ts` |
| 8 | `pnpm scan <url>` already scans one URL with its path, and it has `--min-grade`. | `tools/scan/src/command.ts`, [scan-tool.md](../development/scan-tool.md) |
| 9 | The methodology uses the word "surface" for `api`, `mcp`, `auth` and `content`. | `packages/scanner/src/methodology-2027-01.ts`, [methodology-2027-01.md](methodology-2027-01.md) |
| 10 | The ranking view takes the newest completed scan of a website. When that scan does not qualify, the site leaves the rankings. An older scan that qualifies is not used. | `packages/db/migrations/0015_ranking_headlines.sql` (`latest_completed_ranking_scans`) |
| 11 | The badge reads the newest completed scan of the website from `scans`. | `packages/db/src/Rankings.ts` |
| 12 | The sitemap takes the newest scan of any status for each website. It lists the domain only when that scan is completed and ranked. | `packages/db/src/Scanning.ts` (`sitemapDomains`) |
| 13 | Many readers take the newest scan of a domain, of any status. They are the v1 and v2 report endpoints, the MCP tool, A2A, the compare page and the scan page. | `packages/db/src/Scanning.ts` (`latestScanByDomain`) and its callers |
| 14 | Monitoring attaches a run to any active scan of the website, and it reuses any completed scan in the cooldown. | `packages/db/src/Monitoring.ts` |
| 15 | Report contracts 3 and 4 have no field for the scanned URL. The identity of a report is its domain. | `packages/report/src/schema.ts`, `packages/report/src/next/report-v4.ts` |
| 16 | The runner host, the progress hub, the workflow and the R2 document of a scan use the scan id as their name or key. The scanner queue has one fixed name, and a quota counter uses its bucket key. | `apps/api/src/ScanServices.ts`, `packages/db/src/ScanDocumentStore.ts` |
| 17 | The scan route of the web app accepts `<domain>` and `<domain>/snapshots/<uuid>`. A URL in the path (`https:/<host>/...`) gives the latest result of its host. Another form gives 404. | `apps/web/src/pages/scan/route-data.ts` |
| 18 | Checkpoint 2.9 already skips a URL that is not a site root or a locale root (`not_site_root`). | `packages/scanner/src/checkers/structured-data/trust-pages.ts` |
| 19 | `findOrCreateWebsite` keeps the URL of the first row of a domain. A later scan of the same domain with another scheme reuses that row and its scheme. | `packages/db/src/Scanning.ts` |

Facts 10 to 14 and 19 decide the design. Many statements read `scans` by website. A page scan row in `scans` would need a new filter in each of them. One missed filter changes a grade or removes a site from the rankings. A website row that a page scan creates would also fix the scheme of each later site scan of that domain (fact 19).

## Decisions

| # | Decision | Alternative | Reason |
| --- | --- | --- | --- |
| D1 | Page scans get their own tables (`page_targets`, `page_scans`) and their own R2 prefix. A page scan creates no `websites` row. | Columns `target_url` and `surface` on `scans`, or a page target that refers to a `websites` row. | Facts 10 to 14 and 19. With own tables, no existing statement changes, and a page scan cannot choose the scheme of a site scan. |
| D2 | A page scan runs only the checkpoints with scope `page`. For the origin and site facts, the page report links to the site scan of the same domain. It does not copy that result. | Run the full scan for each page and label each checkpoint. | A full scan sends many requests to the origin. A page scan would then cost a third party as much as a site scan, for each path. |
| D3 | Three scopes: `page`, `origin`, `site`. | Two scopes (`page`, `origin`). | Nine checkpoints judge a fact of the site but read the home page (site identity, trust pages, pricing page). They are not origin probes and not page facts. |
| D4 | The result of a page scan is one page score, without a letter grade. | A page score and an origin score. | One number for one thing. The site grade is the number for the site. A second site number from a part of the checkpoints would differ from the grade. |
| D5 | The target key is the origin (scheme and host) and the normalized path. | Website, path and a surface type. | A later docs profile is another way to score the same stored evidence. It needs no second scan and no second key. |
| D6 | New endpoints under `/api/v2/page-scans`. `POST /api/v1/scan` keeps its behavior: it drops the path and scans the site. | A `surface` field on `POST /api/v1/scan`. | Clients send deep URLs today and get the site result. A new meaning of the same request breaks them. |
| D7 | The public name is "page scan". "Surface" stays a term of the methodology. | `surface: docs`. | Fact 9. |
| D8 | The query and the fragment of a target are removed. The response shows the URL that was scanned. | Keep the query. | A query can hold a token. A log line must hold no query string. Each query value would also be a new key. |
| D9 | No public list of the page targets of a domain. | `GET /api/v2/scans/{domain}/pages`. | A path that a person submitted can be private, for example a share link. |
| D10 | No docs page type in the first version. | Docs weights now. | New weights need measured data. |
| D11 | A hosted page scan accepts the path `/`, also on a host without a site scan. Such a scan is not ranked and gets no grade. | A hosted unlisted site scan with a grade. | An unlisted grade lets a site keep a low score out of the rankings. The local tool already gives the full grade for a preview. |

## Data model

### Tables

A new migration adds two tables, five indexes and one trigger. It changes no existing table, index, trigger or view.

```sql
-- One row per scanned page. No reference to `websites`: a page scan creates no website row.
CREATE TABLE page_targets (
  id TEXT PRIMARY KEY NOT NULL,
  -- The domain of the website rule of `scanTarget`, as in `websites.domain`.
  domain TEXT NOT NULL,
  -- The scheme and the host of the target, as `scanTarget` gives them, without the final slash.
  origin TEXT NOT NULL CHECK (origin = 'https://' || domain OR origin = 'http://' || domain),
  -- The normalized path, from "/" on. No query and no fragment.
  path TEXT NOT NULL
    CHECK (substr(path, 1, 1) = '/' AND length(CAST(path AS BLOB)) BETWEEN 1 AND 1024),
  inserted_at INTEGER NOT NULL,
  last_scanned_at INTEGER
) STRICT;

CREATE UNIQUE INDEX page_targets_origin_path_index ON page_targets (origin, path);

CREATE TABLE page_scans (
  id TEXT PRIMARY KEY NOT NULL,
  target_id TEXT NOT NULL REFERENCES page_targets (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed', 'canceled')),
  methodology_version TEXT NOT NULL,
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('scored', 'not_measurable', 'incomplete')),
  page_score INTEGER CHECK (page_score IS NULL OR page_score BETWEEN 0 AND 100),
  scan_duration_ms INTEGER,
  error_message TEXT,
  started_at INTEGER,
  completed_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- SHA-256 of the R2 object `page-scans/<id>.json`. Set once, at completion.
  document_sha256 BLOB CHECK (document_sha256 IS NULL OR length(document_sha256) = 32),
  CONSTRAINT page_scans_completed_document
    CHECK (status <> 'completed' OR (document_sha256 IS NOT NULL AND outcome IS NOT NULL)),
  -- `IS` and not `=`: a CHECK that gives NULL passes in SQLite.
  CONSTRAINT page_scans_score_with_outcome CHECK ((page_score IS NOT NULL) = (outcome IS 'scored'))
) STRICT;

CREATE UNIQUE INDEX page_scans_target_active_unique
  ON page_scans (target_id) WHERE status IN ('pending', 'running');
CREATE INDEX page_scans_target_inserted_at_index
  ON page_scans (target_id, inserted_at DESC, id DESC);
-- The history of a target: its completed page scans, newest completion first.
CREATE INDEX page_scans_target_completed_index
  ON page_scans (target_id, completed_at DESC, id DESC) WHERE status = 'completed';
CREATE INDEX page_scans_active_index
  ON page_scans (status, updated_at) WHERE status IN ('pending', 'running');

CREATE TRIGGER page_scans_document_immutable BEFORE UPDATE OF document_sha256 ON page_scans
WHEN OLD.document_sha256 IS NOT NULL AND NEW.document_sha256 IS NOT OLD.document_sha256
BEGIN
  SELECT RAISE(ABORT, 'page scan documents are immutable');
END;
```

Rules:

- The tables follow the type rules of [d1-data-model.md](d1-data-model.md): TEXT UUID, INTEGER milliseconds, `STRICT`.
- No category rows and no checkpoint rows go to D1. Only site features read those rows. They are the rankings, the benchmarks, monitoring and the outcome timeline. The scan detail of the pipeline and of the report mail also reads them. None of them applies to a page scan. The page report reads the R2 document.
- `page_score` and `outcome` stay in D1 for the history of a target and for operations.
- A page scan creates no `websites` row and changes none (fact 19). The site block of a page report reads the `websites` row of the domain when one exists.
- The target URL is `page_targets.origin` plus `page_targets.path`, joined as text. The scheme is the scheme of the submitted URL. Two targets with the same path and another scheme are two pages.
- The favicon proxy serves only known websites. A page of a host without a site scan shows no favicon.

### Expand, then contract

The design needs no contract step in D1.

| Step | Change | Old code during the step | Rollback |
| --- | --- | --- | --- |
| E1 (expand) | The migration: two tables, five indexes, one trigger | Ignores the tables | Leave the empty tables |
| E2 | Code that reads and writes the tables, behind `PAGE_SCANS_ENABLED` (off) | No route reaches the code | Keep the flag off |
| E3 | The flag on, first on a test stage, then in production | | Flag off. Stored page scans stay readable by id when the flag returns. |
| C1 (contract) | Remove the flag and the code paths of "off" | | Revert the removal |

The migration deploys before the first code that reads the tables.

### R2 document

- Key: `page-scans/<page scan id>.json`. The prefix is separate, so the reader of site documents (`scans/<id>.json`) can never open a page document.
- Format: as `scan-document/1` (compact JSON, gzip, SHA-256 in the custom metadata, create-only put), with the schema name `page-scan-document/1`.
- Content, part 1: the scan. It holds the id, the target id, the domain, the target URL, the final URL, the path, the status and the methodology version. It also holds the outcome, the page score, the detected surfaces, the times and the WAF facts. `category_scores` holds the state, the percentage and the reason of each headline category.
- Content, part 2: the evidence categories with their page checkpoints, in the checkpoint shape of the site document.
- Content, part 3: the usage preferences of the page.
- `StoredPageScan` in `packages/report/src/page/stored-page-scan.ts` is the schema of the fields that the report reads. It refuses a document whose domain, path or target URL is not the form that `pageTarget` gives. Both use the rules of `packages/report/src/page/path.ts` and `packages/report/src/dns-host.ts`. It also refuses an id that is no UUID, a time that is not UTC, a final URL that is not HTTP or HTTPS, and an outcome that disagrees with the access gate.
- The report builder reads the stored numbers and builds the texts for the locale of the request. The numbers never change after completion.

Size (guess): a page document holds 36 of the 74 checkpoints of the version, so it is about half of a site document.

### Retention

The first version deletes no page scan. The quota bounds the growth. A later sweep can delete old page scans. A sweep deletes data, so it needs its own decision.

## Target rule, cooldown and keys

### The target of a submitted URL

`pageTarget` in `apps/api/src/scans/target.ts` gives the website target, the normalized path and the page URL:

1. Each rule of `scanTarget` applies first (length, scheme, host, credentials, port, private address), with the same refusal texts.
2. The path of the parsed URL is the raw path. An empty path is `/`.
3. The query and the fragment are removed (D8).
4. The path gets the normal form of RFC 3986 section 6.2.2. Each escape is in upper case. An escape of an unreserved character is decoded. Each other character outside `pchar` is escaped as UTF-8. No dot segment stays. The letter case, a final slash and a repeated slash stay.
5. Refused: a control character, a backslash, a bad escape, and escaped bytes that are not well-formed UTF-8 ("URL has an invalid path"). A normalized path over 1024 bytes ("Path is too long (max 1024 characters)").

A second run of the function on its own page URL gives the same target. A property test proves it.

### Keys

| Thing | Key | Value |
| --- | --- | --- |
| Target | `(origin, path)` | Unique index |
| Active page scan | `target_id` | At most one `pending` or `running` row (partial unique index) |
| Cooldown | `target_id` | 1 hour after `completed_at`, the value of a site scan. A request in the cooldown gets the stored report and takes no quota unit. |
| Site cooldown | `website_id` | No change. A page scan does not start, block or reuse a site scan, and the reverse. |
| Page scan budget of a site | `domain` | Quota bucket key (see "Abuse limits") |
| Workflow | page scan id | Idempotency key, as for a site scan |
| Runner host, progress hub | page scan id | Durable Object name, as for a site scan |
| R2 document | `page-scans/<id>.json` | Create-only |
| HTML of the result page | none | `private, no-cache`, as each scan page |
| API answers | none | The default of the frame |

A page scan id and a site scan id are both random UUIDs. The workflow payload carries the kind, so a lookup never depends on which table holds an id.

### Plans of a request

A request for a page scan of a target gets one of these plans:

- **Reuse the active scan.** The target has a `pending` or `running` page scan with a live workflow. A page scan that changed in the last minute also counts as live, because its workflow status can lag. The answer is that scan. It takes no quota unit.
- **Reuse in the cooldown.** The target has a page scan that completed in the last hour. The answer is its report. It takes no quota unit.
- **Replace an orphan.** The target has an active page scan without a live workflow, and it did not change in the last minute. The plan carries the orphan row that the request read. One batch marks the orphan `failed` and creates the new scan. The update of the orphan also checks its `status` and `updated_at`. The batch then fails when the orphan changed after the read, for example when its workflow marked it `running`.
- **New.** The target has no active page scan and no page scan in the cooldown.

Only the last two plans take quota units. A plan only reads. The Worker takes the units first. Then one batch creates the page scan and its target, when the target is missing. A denied request and a failed batch thus write no row.

Failures:

- **The workflow status is not available.** The request gets `503`. It creates nothing and takes no unit.
- **The workflow does not start after the creation.** The answer is the created page scan. The cron sweep starts the workflow.
- **D1 reports an error for the batch.** D1 can commit a batch and still report an error. The Worker reads the page scan by its id. When the page scan exists and is active, the request continues. When another request replaced it, its units stay taken. The request then gives the current page scan, or fails when there is none. It does not create a second page scan. When it does not exist, the units go back. When the read also fails, the units stay taken.

## Checkpoint scopes

Proposal. Not final until the maintainer agrees.

- `page`: the checkpoint judges the scanned page. Its evidence is the HTML, the headers or the status of that page. It can read an origin file to judge the page (robots.txt for 1.2).
- `origin`: the checkpoint probes a fixed location of the origin or DNS. A page scan does not run it. The page report does not show a result for it. The site card links to the site report.
- `site`: the checkpoint judges a fact about the site and reads it from the home page or from links on the home page. A page scan cannot measure it.

| Scope | Role | Checkpoints |
| --- | --- | --- |
| `page` | gate | 1.8 |
| `page` | headline, Access and discovery | 1.2, 1.5 |
| `page` | headline, Readable content | 3.1, 3.2, 3.12, 3.6, `ia.semantic-structure`, 3.5, 3.7, 2.3, 2.4, 2.6, 2.7, 2.8 |
| `page` | headline, Interaction | 3.13, 3.14, 3.9, 3.10, 3.11, 3.15 |
| `page` | bonus | 1.7, 1.9, 1.6 |
| `page` | informational | 4.1, 4.7, 4.9, 5.10, 5.11 |
| `page` | hygiene | 5.1, 5.3, 5.4, 5.5, 5.6, 5.9 |
| `page` | usage preference | te.6 |
| `origin` | headline, Access and discovery | 1.1, 1.3, 1.13 |
| `origin` | headline, Agent interfaces | 4.5, 4.17, 4.19, 4.22, 4.20, `ia.agent-auth-metadata` |
| `origin` | bonus | 1.4, 4.3, 4.4, 4.18, 4.10, 4.11, 4.23, 4.25, 5.7 |
| `origin` | informational | 4.12, 4.13, 4.14, 4.15, 4.16, 4.26, 1.14 |
| `origin` | usage preference | te.2, te.3, te.4, te.7 |
| `site` | headline, Readable content | `ia.site-identity-schema`, 2.9 |
| `site` | bonus | 1.15, 4.21, 4.24, 4.28, 4.29, 4.30 |
| `site` | informational | 4.27 |

The table holds each of the 74 checkpoints of `2027-01` one time: 36 `page`, 29 `origin` and 9 `site`.

Notes on the choices that are not obvious:

- `ia.site-identity-schema` reads the page HTML, but it asks for an `Organization` or `WebSite` node of the site. An inner page without that node is correct. So the scope is `site`.
- 1.13 probes a root path, but it compares the answer with the scanned page as the home page. The fact is a fact of the origin. A page scan does not run it.
- 4.4 and 4.18 are mostly origin probes. A catalog link on the page can also give the card. The site scan covers both sources, so the scope is `origin`.
- 1.9 is `page`: the advertisement is in the headers and the head of the page.

The catalog gives the scope for each version. A later version can change it.

## The page score

Proposal. Not final until the maintainer agrees.

- The gate is 1.8 on the scanned page. A fail gives `not_measurable` with the reasons of the version (`access_challenge`, `access_blocked`, `access_error`). A 404 of the path is `access_error`.
- Each headline category keeps its weight: Access and discovery 35, Readable content 35, Interaction 15. Agent interfaces has no page checkpoint, so its weight leaves the sum.
- A category percentage is the earned points over the applicable points of its page checkpoints. The points are the points of the version.
- The rules R1 to R5, R7 and R10 of [methodology-2027-01.md](methodology-2027-01.md) apply without change. They cover the points of the version, contract errors, the rounding rule and "not measured" with its 25 percent limit. They also cover categories without an applicable checkpoint, and score impacts. The Interaction rule of section 1.5 of that document also applies.
- The page score is the weighted mean of the scored categories. A scan without a page score has no category percentage.
- No letter grade. The colour of the number uses the grade bands of the version.
- The bonus, hygiene, informational and usage preference panels show their page checkpoints. They never change the page score.

Known weakness: Access and discovery has only two page checkpoints (1.2 and 1.5). The weighted mean divides by the sum of the weights of the scored categories. Access and discovery then holds 35 of 85 weight points (41 percent) of the page score. When Interaction is not scored, it holds 35 of 70 (50 percent). Our hypothesis is that most pages pass both checkpoints, so most pages would get that share in full. We do not have a measurement yet.

Before the number is public, we measure the rule on the home pages of recorded scans:

- the distribution of the page score;
- the rank correlation with the site score;
- the number of pages with 100 percent in Access and discovery.

The alternative rule: the page score uses Readable content and Interaction only. The access checkpoints are then a list of pass or fail results above the score.

## What the scanner changes for a page

The scanner gets the target kind (`site` or `page`) as an input. The default is `site`, and each new code path runs only for `page`. A replay of the recorded scans proves that the site results stay equal.

| Checkpoint | Today | For a page target |
| --- | --- | --- |
| 1.2 | "Disallowed" tests the root path `/` | Test the path of the target. With `Disallow: /` and `Allow: /docs/`, a page under `/docs/` is allowed. |
| 1.8 | The texts say "home page" | Page texts in English and Dutch |
| 1.7, 1.8, 1.9 | Code examples show `https://<domain>/` | Show the target URL |
| Each `origin` and `site` checkpoint | Runs | Does not run. The page document does not hold it. |
| The authenticity probe of 1.8 | One request to a missing path of the origin | Not sent |
| Industry classifier | Reads the scanned page | Does not run. Only a site scan sets the category of a website. |

`ScanOptions.target` in `packages/scanner/src/scanner.ts` selects the page mode. A page scan uses `runScan`. `scan` and `scoreRun` need each checkpoint of the version, so they stay site only.

Fetches of one page scan to the scanned origin (measured with the fixture transport):

- the page, and one more fetch after 2 s when the gate fails;
- robots.txt;
- at most 2 linked Markdown files of 1.7;
- the Markdown request of 1.7, a second GET of the page;
- at most 3 link targets of 1.9;
- at most 5 script files of 4.1.

That is at most 14 fetches. Each fetch can also follow up to 5 redirects and retry each request one time (`defaultFetcherConfig` in `packages/scanner/src/fetcher.ts`). The limit is thus 168 HTTP requests, for a site that redirects and fails each time. `packages/scanner/test/page-target-origin.test.ts` asserts both numbers. In one run on 10 public documentation pages, a page scan sent 3 to 9 fetches and took 0.6 to 1.9 seconds.

`maxDurationMillis` gives 82 seconds for a page target. The fixture test measures 77 seconds when each answer takes 19 seconds. The bound is for the default wait between the two page fetches.

When the page redirects, 1.2 needs access to the requested path and to the final path, and te.6 judges the final path. The page decision of 1.2 has the same rule limit and work limit as the linked paths. Above a limit, the crawler counts as restricted, and the text says that no blocked page is confirmed. te.6 has the same limits, and it then gives an unknown preference.

The links of 1.2, 1.7 and 1.9 and the scripts of 4.1 resolve as in a browser: against the `<base>` element, and not inside a `<template>`. A site scan does not read the `<base>` element for links.

Known limit: 1.2 and te.6 read robots.txt of the origin of the requested URL. A site scan of 2027-01 reads robots.txt for 1.2 from the host that serves the homepage. When the page redirects to another origin, the rules of that origin do not count.

## Pipeline

The pipeline of a page scan is the pipeline of a site scan (see [scan-pipeline.md](scan-pipeline.md)) with these differences:

- **Flag.** `PAGE_SCANS_ENABLED` turns page scans on. The default is off. While it is off, the page scan endpoints do not exist, so no request starts a page scan. The cron sweep, the cancel and the progress then do not read `page_scans`. A page scan that runs when the flag goes off still ends in its workflow. A page scan without a workflow stays as it is until the flag returns.
- **Rollback.** Before a rollback to a version before page scans, turn the flag off and wait until no page scan runs. That version skips the workflow of a page scan, and it removes the marks of page scans from the scanner queue. A page scan that finds its share in use at the next question then gives up its slot and waits. In the wrong order, the older version can give page scans more than half of the slots. If the queue then takes back a slot but its answer does not arrive in time, that page scan still runs. More scans than slots then run for a short time. The container limit of 6 still holds.
- **Workflow.** The payload of `ScanWorkflow` has an optional field `kind: "page"`. A payload without the field is a site scan, so a workflow that runs during a deploy keeps its meaning. The step names and the step results are the same for both kinds. Each step takes its reads and writes from a `ScanLifecycle` value: `siteLifecycle` (`scans/lifecycle.ts`) or `pageLifecycle` (`scans/pageLifecycle.ts`).
- **Runner request.** `ScanRequest` has an optional field `pageUrl`. `url` then holds the root of the website. The runner answers `PageCompleted` with the page checkpoints and the page score. A container of a version before page scans ignores the field and scans the site. It never gets the path, so its log cannot hold the path. A failure of a page scan has the mark `target: "page"`, so a failure without it is also the answer of an older container. The workflow does not use that answer. It waits and tries again, as for a container that is not ready.
- **Completion.** The run step stores the page document under `page-scans/<id>.json` and returns the checksum. First it reads the document as the page report does (`decodeStoredPageScan`). The store keeps the first document of a scan, so it must not get a document that the report cannot read. The complete step writes one row update and `page_targets.last_scanned_at`. It writes no category row, no checkpoint row, no ranking projection and no website category.
- **Deadline.** A page scan has its own deadline of 60 s. The scanner needs at most 82 s for a page target (`maxDurationMillis`), and a page scan of a normal site takes some seconds. The deadline thus stops only a scan of a very slow site.
- **Scanner queue.** Page scans use at most half of the slots (2 of 4) and half of the queue (250 of 500). A waiting page scan over the limit of slots keeps its place, and a site scan behind it can start first. Page scans thus never hold all slots. A new page scan over the limit of the queue fails at once. A running page scan that lost its slot always enters the queue, as a running site scan does. So the queue can hold one or two page scans more than its half. The lease of the slot and its renewal before each run are those of a site scan.
- **Cron sweep.** `cleanupPageScans` applies the same table of actions to `page_scans`. Before it starts the workflow of a pending page scan again, it claims the row with `PageScanning.claimRepair`. The claim sets a new `updated_at`, on the condition that the row did not change after the read. A `replace` plan or a stale failure that read the row before the claim then changes nothing, and the repaired page scan stays.
- **Cancel and progress.** `POST /api/v1/scans/{id}/cancel` and `GET /api/v1/scans/{id}/progress` look up the id in `scans` first, then in `page_scans`. The runner host and the progress hub already use the scan id as their name (fact 16). The cancel rules do not change: the cancel token of the scan, and the burst limit of cancels.
- **Log lines.** A log line of the pipeline of a page scan holds the scan id or the domain, not the path. A path can hold a token. `packages/scanner/test/scanner.test.ts` and `apps/api/test/page-pipeline.test.ts` read the log lines of a page scan.

The stack lane (`test/stack/page-scan.test.ts`) starts and reads page scans with the public endpoints. It sets `PAGE_SCANS_ENABLED`.

## API and MCP shapes

Each change is additive. `pnpm api:contract` must report no breaking change.

### REST

| Endpoint | Answer |
| --- | --- |
| `POST /api/v2/page-scans` with `{ "url": "https://example.com/docs/" }` | `202 PageScanAccepted` for a new or active scan. Only the request that creates the scan gets a `cancel_token`. `200 PageReport` in the cooldown. `400` for a body that does not parse. `422` for a refused URL. `429` with `Retry-After` and `reason` (`scan_quota` or `page_scan_budget`). `503` when the quota or the workflow status is not available. |
| `GET /api/v2/page-scans/{id}?locale=en` | `200 PageReport` for a completed scan. `202 PageScanPending` for a pending or running scan. `200 PageScanEnded` for a failed or canceled scan. `404` for an unknown id. |
| `GET /api/v2/page-scans/latest?url=https%3A%2F%2Fexample.com%2Fdocs%2F&locale=en` | `200 PageReport` of the newest completed page scan of the target. `404` without one. `422` for a refused URL. `pageTarget` gives the target, so the scheme is part of the key. The `{id}` route accepts only a UUID, so `latest` is not an id. A URL without a scheme is `https://`. |
| `POST /api/v1/scans/{id}/cancel`, `GET /api/v1/scans/{id}/progress` | Also accept a page scan id |
| `GET /api/v2/checkpoints`, `/checkpoints/{id}`, `/methodology/{version}` | Planned, after the maintainer agrees on the scopes: each checkpoint of `2027-01` gets `scope` (`page`, `origin` or `site`) |

Each endpoint is in the `api` request bucket. `POST` also takes the burst limit. Only a new or a replaced page scan takes units of the scan quota and of the page scan buckets (see "Abuse limits"). A reused active scan and a result in the cooldown take none, as for a site scan. No endpoint lists the targets of a domain (D9). With the flag off, each new route gives 404.

The endpoints are the group `PageScanGroup` (`apps/api/src/http/groups/PageScanApi.ts`) with its handlers in `handlers/pageScanHandlers.ts`. The group is not part of `IsAgentReadyApi`. `workerRoutes` adds it, and `/openapi.json` lists it, only when the flag is on. With the flag off, the routes do not exist and the public document does not change. `pnpm api:contract` checks both documents. `apps/api/contract/page-scans.json` holds each path and each schema that the flag adds.

- `POST` reads `url` only from the body. It does not read the query, because the log of a proxy can hold a query, and a path can hold a token.
- The report of a cooldown answer is in English. `GET` with `locale` gives the other language.
- A completed page scan whose document is missing or not readable gives `503`, on each endpoint. The log then has the page scan id and the reason, not the path.
- When the database does not answer, each endpoint gives `503` with `Retry-After`.
- A body that does not parse gets the `400` of the request frame, as on each endpoint. This answer is not a problem document. See "The request frame" in [api-surface.md](api-surface.md).
- `target.url` has the normalized domain as its host, for example `https://bücher.example/news`. It is not always a URI of RFC 3986.
- A `429` with a `reason` has the `RateLimit-*` headers of the limit that is used up. A `429` of the burst limit has no `reason`.

`PageScanAccepted` (`cancel_token` is optional, as in the accepted answer of a site scan):

```json
{
  "id": "0b0f...",
  "status": "pending",
  "methodology_version": "2027-01",
  "target": { "url": "https://example.com/docs/", "domain": "example.com", "path": "/docs/" },
  "poll_url": "/api/v2/page-scans/0b0f...",
  "retry_after": 5,
  "message": "Page scan started.",
  "cancel_token": "..."
}
```

`PageScanPending` has `id`, `status`, `methodology_version`, `target`, `retry_after` and `message`. `PageScanEnded` has `id`, `status` (`failed` or `canceled`), `methodology_version`, `target` and `message`. For a failed page scan, `message` is the reason of the failure.

`PageReport` (abbreviated: the example shows one category and the status of one checkpoint):

```json
{
  "schema_version": "page-1",
  "id": "0b0f...",
  "status": "completed",
  "methodology_version": "2027-01",
  "target": {
    "url": "https://example.com/docs/",
    "final_url": "https://example.com/docs/",
    "domain": "example.com",
    "path": "/docs/"
  },
  "outcome": { "status": "scored", "reason": null },
  "page_score": 82,
  "score_bands": [
    { "band": "good", "min_score": 75 },
    { "band": "fair", "min_score": 60 },
    { "band": "poor", "min_score": 0 }
  ],
  "access_gate": null,
  "categories": [
    {
      "id": "readable_content",
      "label": "Readable content",
      "weight": 35,
      "state": "scored",
      "percentage": 78,
      "unavailable_reason": null,
      "checkpoints": [
        {
          "checkpoint_id": "ia.server-rendered-content",
          "legacy_ids": ["3.1"],
          "scope": "page",
          "status": "pass"
        }
      ]
    }
  ],
  "panels": [],
  "issues": [],
  "site": {
    "domain": "example.com",
    "url": "https://example.com/",
    "overall_score": 88,
    "letter_grade": "B",
    "methodology_version": "2027-01",
    "scanned_at": "2026-12-20T10:00:00.000000Z",
    "report_url": "https://isagentready.com/en/scan/example.com"
  },
  "scanned_at": "2026-12-22T10:00:11.000000Z",
  "report_url": "https://isagentready.com/en/scan/example.com/pages/0b0f..."
}
```

- A checkpoint has each field of a contract 4.0 checkpoint (`CheckpointV4` in `packages/report/src/next/report-v4.ts`) plus `scope`. `checkpoint_id` is the stable id, and `legacy_ids` holds the number.
- `site` is the newest completed site scan of the domain at the time of the request, or `null`. It is context, not a part of the stored result. `site.url` is the URL that the site scan scanned. Its scheme can differ from the scheme of the page.
- `target.final_url` is the URL after the redirects, without credentials, query and fragment.
- `access_gate` is `null` unless the gate fails. It then has the shape of contract 4.0, with texts about the page. The remedies are `allow_verified_agents`, `allow_ai_user_agents`, `check_url` (404 and 410) and `serve_page`. The report then has no other checkpoint, panel or issue. One failed row of 1.8 is enough, also when its points are invalid, when a second row passes, or when the outcome is `incomplete`.
- `issues` are sorted by their effect on the page score, then by their points. `score_impact` is `null` without a page score (rule R10). It is also `null` when a pass lowers the page score. A pass of 3.1 can do that, because it can bring Interaction into the score. Such an issue sorts as an issue without an effect.
- The `verify` commands of a checkpoint request the page, with its URL as one shell argument. The `rescan` command starts a new page scan. 1.2 and 5.1 have their own expected results: the path of the page, and the scheme after the redirects.
- `adoption_percentage` of the bonus panel is `null`: a page scan runs only a part of the bonus checkpoints.
- Text of the scanned site is bounded. Control and bidi characters, tabs and line breaks are visible escapes. Only a code example of the catalog in a recommendation keeps its line breaks.

The report works without the page score. While the page score is not public, `page_score`, `score_bands`, each `percentage` and each `score_impact` are `null`, and `outcome` stays `scored`. The issues then have the order of their points. The points of each checkpoint stay in the report. The rule is public, so a reader can calculate the score from them. The report withholds the number, it does not keep it secret.

### MCP

| Tool | Input | Output |
| --- | --- | --- |
| `scan_page` | `url` (required), `locale` | A started state with the id, the target and the report URL, or the `PageReport` in the cooldown |
| `get_page_results` | `url` (required: the page URL), `locale`, `only_failing` | The `PageReport`, a pending state, or `not_found` |

- Both tools are in the toolset `scans` of the hosted server (`/mcp`).
- The output schema of each tool accepts each successful answer of that tool. For `scan_page`, that is the started state or a `PageReport`. For `get_page_results`, that is a `PageReport`, the pending state or `not_found`. A test sends each state through the MCP SDK client, which validates the result against the schema.
- `scan_page` has the annotations of `scan_website` (`readOnlyHint: false`, `openWorldHint: true`). `get_page_results` has the annotations of the read tools.
- `scan_page` takes the burst limit and the quota, as `scan_website` does.
- `scan_website`, `get_scan_results` and `compare_websites` do not change. Their input schemas are closed, so a client that validates them sees no difference.
- `/.well-known/mcp.json`, `/AGENTS.md` and the server instructions name the two tools. The Agent Skills index has the skill `scan-page`. They are there only when the flag is on. The server card has no tool list, so it does not change.
- A successful answer has a `state` (`started`, `pending`, `running` or `not_found`) or is a `PageReport`. An active page scan has priority over an older report. A page scan that failed or that a person canceled is not an answer.
- `only_failing` keeps the checkpoints with the status `fail` or `partial` in each category and each panel. The issues do not change.
- A refused URL, a limit, an error of the database and a result that is not readable are tool errors (`isError: true`) with only a text. A refused URL has the code `invalid_url`, and a limit has the code `rate_limited`, in `_meta["io.isagentready/error"]`.
- The text of a long report is a compact form. It refers to `structuredContent` for the fix steps of the page. The issues do not have the failed checkpoints of the panels. These have their own fix steps in the panel. `get_checkpoint` has the steps for the website, so the text does not name it.
- The output schema permits a number in `page_score`, as the `PageReport` contract does. While the page score is not public, each answer has `null`.
- With the flag off, a call of one of the tools gives the answer for an unknown tool.

The tools are in `apps/api/src/mcp/pageTools.ts`, and their output schemas in `apps/api/src/mcp/pageToolSchemas.ts`. The first request that lists the tools builds the schemas.

### CLI and the npm MCP server

The command-line client and the npm MCP server are in other repositories. They are not the local scan tool (`pnpm scan`) of this repository.

- The CLI gets `isagentready scan <url> --page`, which starts a page scan, and `isagentready results <url> --page`, which reads one. The URL holds the scheme. A URL without a scheme is `https://`.
- Without `--page`, a URL with a path scans the site, as today. The CLI then prints one line: the tool scans the site, and `--page` scans only the page.
- The npm MCP server gets the tools `scan_page` and `get_page_results` over the REST endpoints.
- The local scan tool gets `--page` for the page mode and an option for a minimum page score, for a CI job.

### A2A

No change. A task is a site scan.

## UI states

The funnel of a site scan does not change. A URL with a path still starts a site scan by default.

### Entry

| State | What the visitor sees |
| --- | --- |
| A URL without a path | As today |
| A URL with a path, while the visitor types | One line under the field: "We scan the whole site example.com." and a text button "Scan only this page". The URL check endpoint (`/internal/web/scan-target`) returns the path. |
| A posted URL with a path, without JavaScript | A site scan starts, as today. The redirect goes to the scan page with `?page=<page URL>`. The page URL is the `targetUrl` of `pageTarget`, encoded, so it holds the scheme. |
| The scan page with `?page=` | A notice card above the result or the progress: "You entered a page URL. This is the result for the whole site." (without a result: "This scan covers the whole site.") and a form button "Scan only /docs/guide/". The button posts the page URL of `?page=`. The server HTML holds the card, so it works without JavaScript. |
| The page scan button | `POST /:locale/scan` with `scan[url]` and `scan[target]=page`. The same-site check of a scan post applies. |

The page can hold a token in its path. The site keeps it out of each place that another person or system reads:

- The API Worker checks the URL of `?page=` again. The card shows only for a page of the domain of the scan.
- A response with `?page=` has `Referrer-Policy: same-origin` and `X-Robots-Tag: noindex` (`apps/web/src/shell/page-scan-private.ts`). The canonical link and the usage events have no query. The web Worker keeps no log of a request URL.

With JavaScript, the form also opens the scan page with `?page=`. A visitor who starts the scan before the URL check ends then still sees the card. The button under the field posts the form as a browser does, so the server gives the same answers with and without JavaScript. It comes after the scan button, so Enter in the field scans the site.

The entry needs no flag of its own. While page scans are off, the URL check gives no path, so no line, no card and no `?page=` shows. The WebMCP Audit site has no entry.

### The page scan route

`/:locale/scan/<domain>/pages/<page scan id>`. The head always has `noindex, follow`. The page is not in the sitemap and has no Open Graph score image.

| State | What the visitor sees |
| --- | --- |
| Queued, starting, running | The progress view of a site scan, with the label "Page scan", the target path and the steps of the page mode. The live progress uses the same socket and the same polling fallback. |
| Completed, scored | The header: favicon, domain, path, the label "Page scan", Rescan and copy link. The number of checks that pass, and the results of the three steps Find, Read and Act. A category that does not apply counts for no check. The first three fixes. The site card. When the page score is public, the score with its colour band replaces the number of checks. A page never has a letter. The checkpoints and the signal panels. The history of this page (the last 10 page scans). The next steps: the prompt, the Markdown export and the JSON link. |
| Completed, redirected | A line under the header: "Redirected to <final URL>". A redirect to another host says so. |
| Completed, not measurable | "Not measurable" in place of the result, the gate facts and the remedy. A 404 and a 410 have their own remedy, and no prompt for a coding assistant. |
| Completed, incomplete | The reason, no score, and the checkpoints that were measured |
| Failed, canceled, stale | The failed view of a site scan with the URL of the page, and "Try again" |
| Completed, but the stored result is not readable | "We cannot read this result", the URL of the page and a button for a new scan. Inside the cooldown, a text in place of the button says when a new scan is possible. |
| Cooldown | The stored result and "This page was scanned recently." |
| Scan limit or page scan budget for the site or the day | A text with the minutes to wait, rounded up (429 with `retry-after`) |
| The scan service does not answer | A text that asks to try again (503) |
| Refused URL or path | The form with the message (422) |
| Unknown id, or an id of another domain | "Scan Not Found" with status 404 |
| Flag off | The same 404 |

A page scan has no badge card, no PDF report form, no share menu, no compare action, no rank and no industry.

The site card shows the site grade, the score, the date, the scanned URL of the site and a link to the site report. When the scheme of the site scan differs from the scheme of the page, the card says so. Without a site scan, it shows "No site scan yet" and a button that starts one.

The path is text of the visitor. The page bounds it and shows control and bidi characters as escapes. The path breaks after a slash. A part that is wider than its line breaks inside.

The path can hold a token. The web Worker keeps it in the body of the page:

- The title, the description and the other tags of the head have the domain only. The URL of the page has the domain and the id.
- Each response of a page scan path has `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex` and `Cache-Control: private, no-cache` (`apps/web/src/shell/page-scan-private.ts`). The link to the scanned page has `rel="noopener noreferrer nofollow"`.
- The usage events get the path `/scan`, without the domain and without the id. The copy buttons send no snippet id that names a page scan.
- The forms post the URL in the body. A redirect names the id and never the path.
- Each post to a page scan path is a page scan, also without `scan[target]`. It never starts a site scan.
- A client that prefers `text/markdown` gets the HTML page. The Markdown is at `?export=markdown`. When the API cannot read the report now, an export answers 429 or 503 as text.

The web Worker does not read the flag. The internal endpoints of the API Worker answer 404 while the flag is off, and the web Worker then shows "Scan Not Found". The WebMCP Audit site has no page scans, because a page scan has no Agent interfaces category. It answers 404 for each page scan path.

The page works without JavaScript: each button is a link or a form post. With JavaScript, a scan that runs shows its live progress. At the end, the page loads the result and moves the focus to the path.

The views are in `apps/web/src/pages/scan/page-scan/`. They use the parts of the site report for the fixes, the checkpoints, the signals and the gate facts. The view model is `packages/scan-page/src/page-scan.ts`.

Each text comes from the `web` catalog in English and Dutch. The checks of each UI change:

- captures at 1440 and 390 px, light and dark, `/en` and `/nl`;
- a long path (200 characters without a slash) and a long Dutch text;
- keyboard only and 200 percent zoom;
- axe.

## Abuse limits

A page scan lets a stranger name a path on a third-party origin. The limits bound the load on that origin, the load on the scanner and the stored data.

| Limit | Value | Store | New |
| --- | --- | --- | --- |
| URL rules of a site scan (scheme, host, port, credentials, private address) | As today | `scanTarget` | No |
| Path rules, query and fragment removed | 1024 bytes | `pageTarget` | Yes |
| Private address at connect time, each redirect checked | As today | The runner and the pinned transport | No |
| Starts per address | 20 per minute, shared with site scans | Rate Limiting binding | No |
| New scans per address | 100 per hour, shared with site scans (`scan:<ip>`) | `ScanQuotaCounter` | No |
| New page scans across all domains | 10,000 per UTC day (`page_scan_global:<day>`) | `ScanQuotaCounter` | Yes |
| New page scans per domain | 20 per hour (`page_scan_site:<domain>`) | `ScanQuotaCounter` | Yes |
| New page scans per address and domain | 5 per hour (`page_scan_site_ip:<domain>:<ip>`) | `ScanQuotaCounter` | Yes |
| Active page scans per target | 1 | D1 partial unique index | Yes |
| Cooldown per target | 1 hour | D1 | Yes |
| Page scans in the scanner queue | 2 of 4 slots | `admission.ts` | Yes |
| HTTP requests of one page scan to its origin, with redirects and retries | 168 (14 fetches) | Scanner test | Yes |
| Deadline of one page scan | 60 s | Runner host | Yes |
| Request bucket of the API | 100 per hour per address (`api`), 1000 for `mcp` | Frame | No |

- A stage can set `PAGE_SCANS_PER_DAY`. The default is 10,000. Zero stops new page scans.
- The Worker uses one counter for each UTC day. The key contains the number of days since the Unix epoch.
- The Worker reserves units in key order. It returns each unit if another counter refuses the scan or the database cancels the batch.
- The API returns `429` with `page_scan_budget` for a domain limit or the daily limit. For the daily limit, `Retry-After` gives the seconds until midnight UTC.
- The domain limits use fixed hours. For one domain, 20 scans can send 280 requests without redirects or retries. With redirects and retries, the maximum is 3,360 requests for those scans.
- Starts near an hour boundary can use two consecutive budgets. Redirects can send requests to other domains.

Known limits that stay:

| Limit | Effect | Why it stays |
| --- | --- | --- |
| All users share the daily budget | When users exhaust the budget, new page scans stop until midnight UTC. | This limits storage growth. Site scans, active page scans and stored results stay available. |
| A person can use the hourly page budget of a domain | Four addresses can block new page scans of one domain for the hour. Stored results stay readable. | A site scan has the same property through its cooldown. A budget for a verified owner needs an ownership proof for a path. |
| A path can be a link with a side effect on GET | The scanner sends GET requests to a path that a stranger names: the page, a retry, and the Markdown request | Each link preview service does the same. The query is removed, and the scanner identity is public. |
| A page report is public for a person who has its id, or who knows the exact page URL | A scan of a private path makes its report readable by that path | No list endpoint, `noindex`, and no path in a log line. The page says that results are public. |

## What stays root only

| Feature | Why |
| --- | --- |
| The site grade and the v1, v3 and v4 site reports | They read `scans` (fact 13) |
| Rankings, the rank of a site, the industry, the unranked lists | Fact 10 |
| The badge | Fact 11 |
| The sitemap, the Open Graph score image, the indexed scan page | Fact 12. A page scan is `noindex`. |
| Monitoring: baseline, policy, runs, alerts, events | Fact 14. A page needs an ownership proof for a path. |
| Benchmarks and the checkpoint rates | They read the checkpoint rows of `scans` |
| The outcome timeline and interventions | They read scans by website. `outcome_interventions.related_scan_id` refers to `scans`. |
| The PDF report and the lead form | `report_requests.scan_id` refers to `scans` |
| Compare pages, `compare_websites` | They compare two site scans |
| A2A tasks | A task is a site scan |
| The `origin` and `site` checkpoints | A page scan does not run them |
| Site audits | A crawl of a site with its own tables (`site_audit_*`) |

## Proof that the site grade and the rankings do not change

Each change of shared code runs these checks. The first four are the gate for a merge.

| # | Invariant | Check |
| --- | --- | --- |
| I1 | A page scan writes no row in `scans`, `scan_categories` or `scan_checkpoints`. It changes no ranking column of `websites`, no row of `unranked_results` and no ranking count. | Stack lane: a checksum of each of those tables before and after a page scan to each end state (completed, not measurable, failed, canceled) |
| I2 | The scanner gives the same site result | A replay of the recorded scans before and after the change: the same outcome, score, grade, surfaces and status of each checkpoint |
| I3 | The public contract has no breaking change | `pnpm api:contract` |
| I4 | The answers of the existing endpoints stay equal | Fixture requests to each existing endpoint on the base and on the change: the same status, headers and body. Only the additive fields of this design (for example `scope`) can differ. |
| I5 | A page scan of a new host creates no `websites` row. The host is in no ranking, no sitemap, no rankings search result and no home page count. | Stack lane: a page scan of a new fixture host, then a read of `websites`, the rankings, the sitemap and the rankings search |
| I6 | A site scan and a page scan of one website run at the same time without an effect on each other. A page scan with `http://` before the first site scan of a new domain does not change the scheme of that site scan. | Stack lane with two requests, and a stack lane with a mixed scheme on a new domain |
| I9 | A page scan and a site scan of one domain with two schemes stay apart | Fixtures with an `http://` and an `https://` page scan of one path, with different results. Each lookup by page URL gives its own result. The site card names the scanned URL of the site. |
| I7 | A workflow payload without `kind` runs as a site scan | Unit test of the pipeline with an old payload |
| I8 | `GET /api/v1/scan/{domain}` of a domain with only page scans answers 404, as today for a domain without a scan | API test |

When I2 finds a difference, the change alters a score. It then needs a decision of the maintainer before the merge.
