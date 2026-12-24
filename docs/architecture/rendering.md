# Rendering: PDF reports, OG images, the badge and the dropped browser probe

Status: phase 9 of the migration plan. Date: 2026-12-02. Branch `feat/rendering`.

This document records the decision for each output that the product renders outside a normal page, the measurements behind each decision, the code, the storage rules, the limits and the cost. The Elixir sources stay the specification of the behaviour: `Isagentready.Rendering`, `ReportGenerator`, `OgImageGenerator`, `ReportJob`, `report.html.heex`, `og_image.html.heex`, `ReportController`, `OgImageController` and `BadgeSVG`. `BrowserProbe`, `BrowserTasks` and `BrowserProxy` have no port: the owner dropped the browser probe on 2026-12-03.

Labels: "measured" is a value from a run that this document describes. "Inferred" follows from measured values or from the code. "Guess" has no measurement. "Docs" is a value from the Cloudflare documentation, read on 2026-12-02.

## Decisions

| Output | Decision | Rejected | Main reason |
| --- | --- | --- | --- |
| PDF report | Browser Rendering over CDP through the Workers binding. The Worker gives the browser the print HTML with `Page.setDocumentContent`; there is no print route. | A PDF library in the Worker (pdfkit). Browser Rendering against a public print route. Browser Rendering quick action `pdf`. | Layout and tagged structure come from the HTML for free. The cost at 100 times the volume stays inside the included hours. |
| OG image | SVG from a pure function, rasterized by resvg (WebAssembly) in the Worker at 2400 by 1260 pixels. | A Browser Rendering screenshot. Satori. | No browser session for a static card; 33 KB of JavaScript and a 0.9 MB (gzip) WebAssembly file. |
| Badge | Built by the API unit (pull request 167, merged): a pure SVG function with `ETag` and cache headers. | | Out of scope here. The check of hostile values is in "Badge". |
| Browser probe | Dropped (owner decision of 2026-12-03). The new stack has no probe. See "Browser probe". | Browser Rendering. Chromium in a separate container behind a pinning SOCKS5 proxy. | The probe is experimental, not scored and off in production. Browser Rendering cannot keep the egress rules, and the container costs a second image and a Durable Object. |

## Measurement setup

- Machine: macOS arm64, 10 cores, shared with other units. The load average was 18 to 70 during the runs. Each timing states its load.
- Browser: Chromium headless shell build 1254 (the Playwright cache), the same engine family as Browser Rendering. A local run measures the render work. It does not measure the Cloudflare overhead of a session start, the network between the Worker and the browser, or the billing rounding. No Cloudflare credentials were in the environment, so no number below comes from Cloudflare itself.
- Reports: synthetic stored scans of methodology `2026-10-30` with all active checkpoints. Sizes: small (all pass, no recommendations), medium (40 % fail, short texts, 2 browser tasks), large (all fail, details of 40 words, recommendations of 140 words, 4 browser tasks), hostile (markup, a `javascript:` URL, bidi and control characters in every text of the site). These inputs are a historical record of the measurement on 2026-12-02, when the PDF had a browser task section. The PDF has no such section now.
- Scripts: the bench scripts ran from a scratch directory against the repository source. "Reproduce the measurements" at the end lists the method of each.

## PDF report

### Options

1. **Browser Rendering, print HTML through CDP (chosen).** The report workflow builds the print HTML with `reportHtml` (`packages/rendering`), opens one session through the binding (`GET /v1/devtools/browser`, a raw CDP WebSocket), sets the document with `Page.setDocumentContent` on `about:blank`, fails every request of the page with `Fetch.enable` and `Fetch.failRequest`, and prints with `Page.printToPDF` (`generateTaggedPDF`, `generateDocumentOutline`, A4, no margin, backgrounds). The PDF comes back as a stream in chunks of 256 KiB with a byte limit of 10 MiB. `Browser.close` ends the session at once, so the billed time ends with the print.
2. **Browser Rendering against a print route.** The browser would load a URL of the Worker. That needs a public route that serves private report HTML behind a second token, and a fetch from the browser back to the Worker. Option 1 gives the same output without either.
3. **Browser Rendering quick action `pdf`.** One call, billed by browser time only (docs: quick actions are "charged for browser hours only"). The local emulation of Alchemy supports only the CDP session protocol, so the stack lane could not run the real path. It also has `cacheTTL` 5 s by default, which would cache private report HTML at Cloudflare. Option 1 keeps the same cost below the concurrency limit (see "Cost").
4. **pdfkit in the Worker (prototype).** No browser. The layout (tables, the radar, the gauge, page breaks) is hand-written code, and the tagged structure is hand-written too.

### Measurements

Local Chromium, 5 runs per size, load average 18 to 28. "Render" is `setContent` to the last PDF byte. "Session" adds the browser start and the close: the part of a session that Browser Rendering bills.

| Size | HTML | Render median (min to max) | Session median (min to max) | PDF | Pages | Tagged | Fonts in the PDF |
| --- | --- | --- | --- | --- | --- | --- | --- |
| small | 155 KB | 65 ms (63 to 138) | 219 ms (192 to 473) | 354 KB | 6 | yes | Clash Display and DM Sans subsets only |
| medium | 168 KB | 79 ms (68 to 84) | 259 ms (197 to 298) | 410 KB | 8 | yes | same |
| large | 174 KB | 70 ms (65 to 95) | 215 ms (192 to 294) | 418 KB | 10 | yes | same |

- The HTML is 150 KB or more because it holds the four WOFF2 fonts as `data:` URIs (85 KB of font files, measured). The PDF holds subsets of the same fonts.
- The CDP client of this change (`apps/api/src/rendering/printer.ts`) against the same Chromium: the large report in 171 ms, 427 627 bytes, `%PDF-` magic, 0 blocked requests (one run, measured). A test page with a stylesheet, an image and an iframe to `10.0.0.1` gave a PDF and 3 blocked requests (one run, measured).
- The first runs showed two system fonts in the PDF (Lucida Grande, Zapf Dingbats) for the status marks. The marks are now inline SVG shapes, and only the bundled fonts remain (measured). A fallback font would differ between macOS and the Linux browsers of Cloudflare.
- Structure tree of the medium PDF (`pdfinfo -struct`, measured): 1 `H1`, 3 `H2`, 6 `H3`, 5 `Table`, 20 `TH`, 82 `TR`, 4 `L` with 21 `LI`, 1 `Figure` (the radar, with a title). The Phoenix PDF of the same scan has no `H1`, no `H3`, no `Figure` and 10 `LI`.
- Text: `pdftotext` extracts every word of the report (measured): the text is selectable and a screen reader can read it in the tag order.
- Page breaks: each section starts a page (`break-before: page`), a checkpoint row and a recommendation never split (`break-inside: avoid`), and the table header repeats on each page (`display: table-header-group`). The large report shows this on its 10 pages (visual check of the pages, measured).

pdfkit prototype, the large report as text rows with tags, 10 runs in Node, load average 50 to 65: 60 ms median, 28 KB, 9 pages, tagged (measured). Its bundle for the browser platform: 589 KB minified, 233 KB gzip (esbuild, measured). It has no table layout, no radar, no gauge and no CSS: each of these would be new drawing code.

### Cost

Prices (docs, page updated 2026-11-20): Workers Paid includes 10 browser hours a month, then $0.09 an hour, and 10 concurrent browsers as a monthly average of the daily peak, then $2.00 a browser. Cloudflare sums the seconds of a day and rounds the month to whole hours.

Volume: production holds 203 report requests and 183 reports in total (2026-12-02, [the data model](d1-data-model.md)). No date range was available, so the present volume is a guess: at most 50 reports a month. 100 times that is 5 000 a month.

| Case | Browser time per report | Hours a month | Above the included 10 hours | Cost a month |
| --- | --- | --- | --- | --- |
| Present, local session time | 0.26 s (measured median, medium) | 0.004 | 0 | $0 |
| Present, guess of 10 s with the Cloudflare overhead | 10 s (guess) | 0.14 | 0 | $0 |
| 100 times, local session time | 0.26 s | 0.36 | 0 | $0 |
| 100 times, 10 s each | 10 s (guess) | 13.9 | 4 (rounded) | $0.36 |

Concurrency: the render gate allows 2 sessions at the same time (`REPORT_RENDER_CAPACITY`), so the daily peak stays below the 10 included browsers. Per report cost at 100 times the volume with 10 s each: $0.36 / 5 000 = $0.00007 (inferred). pdfkit would cost Worker CPU only: 60 ms a report, inside the 30 million included CPU milliseconds at both volumes (inferred). Both options cost $0 at both volumes; the choice follows from quality.

### Decision

Option 1. It keeps the layout of the Phoenix report, makes a better tagged structure from semantic HTML, and has no dependency: the CDP client is 170 lines. Limits of the choice:

- A session start at Cloudflare is not measured. The docs give 3 new browser instances a second and 200 concurrent sessions an account (docs, page updated 2026-11-28); the gate stays far below both.
- `GET /v1/devtools/browser` through the binding is the path of the local emulation and of the CDP endpoint of Browser Rendering (changelog 2026-04-10). It is not verified on Cloudflare in this change; the preview commands at the end verify it.
- A Workers WebSocket message has a limit (32 MiB since 2026, 1 MiB before). The stream read keeps each message under 350 KB (256 KiB of PDF as base64).

## OG image

### Options

1. **SVG plus resvg in the Worker (chosen).** `ogCardSvg` (report v3) and `ogCardV4` (report 4.0, `packages/rendering`) draw the card with fixed coordinates in a frame of 1200 by 630 units. Both use the Grade Panel layout of `og-panel.ts` (see "The OG card"). `ogPng` rasterizes it with `@resvg/resvg-wasm` 2.6.2 at twice that size, 2400 by 1260 pixels, the density of the production image. resvg gets the two DM Sans TrueType files and the Archivo ExtraBold TrueType file as bytes, and loads no system font.
2. **Browser Rendering screenshot** of the Phoenix card HTML, as production does today.
3. **Satori plus resvg.** Satori turns JSX with flexbox into SVG. The card has a fixed layout, so the flexbox engine adds size and no function.

### Measurements

| Measurement | Value | Runs, load |
| --- | --- | --- |
| resvg render of the card, wall time | median 123.5 ms (93 to 535) | 25 runs, load 70 |
| resvg render, CPU time of the process | median 104 ms (max 436) | 25 runs, load 70 |
| resvg WebAssembly start | 4.2 ms | 1 run |
| SVG build | 0.1 ms | 25 runs |
| PNG size | 94 KB | |
| Chromium screenshot of the Phoenix card at 2x, render | median 223 ms | 5 runs, load 70 |
| Chromium screenshot, session (start to close) | median 460 ms | 5 runs, load 70 |
| Chromium screenshot PNG at 2x (Phoenix setting) | 610 KB | |
| JavaScript of `ogCardSvg` and `ogPng`, minified | 91 KB (33 KB gzip) | esbuild |
| `index_bg.wasm` of resvg | 2.48 MB (947 KB gzip) | |
| Satori, minified | 1.83 MB (692 KB gzip), and it still needs resvg | esbuild |

The load average of 70 on 10 cores makes the resvg times pessimistic. Why not faster: the render rasterizes 756 000 pixels with anti-aliasing, gradients and text shaping. The Worker limits (docs, page updated 2026-11-25): 30 s CPU per request by default, 128 MB memory per isolate, 64 MiB uncompressed script size, 1 s for the global scope. The card uses about 3 MB of pixel memory (1200 × 630 × 4, inferred). The WebAssembly file is an upload module (`CompiledWasm`), so it costs no start time; the Worker loads it with a dynamic import at the first render.

Cost: Workers Paid includes 30 million CPU milliseconds a month, then $0.02 a million (docs). At the present volume (about 50 scans a day, the plan) one render per scan is 50 × 0.1 s = 5 s of CPU a day: $0 (inferred). At 100 times: 5 000 renders a day, 500 s a day, 15 million ms a month: $0 (inferred). A screenshot at 100 times would use 5 000 × 0.46 s = 38 browser hours a month: 28 hours above the included 10, $2.52 a month (inferred from the local session time).

### Measurements of 2026-12-04 (2400 by 1260 pixels)

The audit of 2026-12-04 found the card of a 4.0 scan at half the production density. The card now renders at 2400 by 1260 pixels. At that size the background took most of the CPU: three color fields that covered the whole card with a radial gradient, and a grid pattern. resvg shades each pixel of such a fill. The fields are now ellipses that end where their gradient is transparent, and the grid is one path. The pixels stay the same: 0.003 % of the channels differ by more than 2 of 255, at most by 8 (measured, the card of a real 4.0 report).

| Measurement (one rasterization with `ogPng`, Node, the same WebAssembly file) | Before (1200 by 630, old 4.0 card) | After (2400 by 1260, new 4.0 card) | Runs, load |
| --- | --- | --- | --- |
| CPU time, median (minimum to maximum), scored card | 104 ms (94 to 388) | 141 ms (129 to 224) | 25 runs each, load 49 |
| CPU time, grade C card | 101 ms (92 to 118) | 138 ms (125 to 148) | 25 runs each |
| CPU time, not-measurable card | 106 ms (90 to 129) | 132 ms (122 to 148) | 25 runs each |
| Wall time, median, scored card | 250 ms | 371 ms | 25 runs each, load 49 |
| PNG size | 89 to 92 KB | 216 to 237 KB | |
| Rasterization only, new card, background as full-card gradients and a pattern | | 360 ms CPU | 15 runs, load 36 to 44 |
| Rasterization only, new card, background as ellipses and one path | | 91 ms CPU | 15 runs, load 36 to 44 |

The journey card of 2026-12-04 (four sites, 25 runs each, load average 5 to 8, measured): CPU median 86 to 91 ms (maximum 366 ms, one run), PNG 135 to 155 KB. The load was lower than in the table above, so the two rows do not compare one to one.

Why not faster: a blank card of 2400 by 1260 pixels takes 54 ms of CPU (measured): the PNG encoding of 3 million pixels. The text and the radar take most of the rest. The CPU is measured in Node, not in workerd: the clock of a Worker does not advance during computation, so a Worker cannot measure its own CPU time. Workers Logs report the CPU time of each request on Cloudflare; read it after a deploy to a preview stage. The production PNG is 630 to 750 KB (measured, three sites).

Cost at the worst case of "Limits and abuse": 5 000 renders a day at 0.224 s (the measured maximum) is 1 120 s a day, 34 million CPU milliseconds a month. That is 4 million above the included 30 million: $0.08 a month (inferred). At the present volume the cost stays $0.

### Decision

Option 1. Limits: the size of a text in resvg is not available to the SVG builder, so `fitDomain` has a table of advance widths for the characters of a domain, one for DM Sans Medium and one for Archivo ExtraBold; another character counts as the widest. A test reads each width from the font file. A second test reads the `cmap` table of each bundled font and checks that each character of each card text has a glyph in the font that draws it: the old 4.0 card had the "≥" sign, which DM Sans does not have, and resvg drew a missing-glyph box.

## Report 4.0

A scan under methodology `2027-01` has report contract 4.0. Both outputs read `reportV4Model(report)`: it bounds and cleans each text with `plainText` (the bounds of "Untrusted text"), and it takes each color from a fixed table. The owner chose layout "B+C 2" for the 4.0 result page (branch `feat/result-view-2027-01`) on 2026-12-04, and the Grade Panel for the OG card on 2026-12-18. The outputs follow that choice. There is no radar: a radar of four axes is a diamond, and a site without agent interfaces (about three of four sites) gets a triangle.

The journey has four steps: Get in (the access gate), Find (Access and discovery), Read (Readable content) and Act (Interaction, and Agent interfaces when the site advertises an interface). The result view groups the categories the same way (`journeySteps` and `stepOf` in the model).

| Part | OG image | PDF report |
| --- | --- | --- |
| Score and grade | A panel in the color of the grade with the grade, the score and "out of 100" | Gauge with the score, grade badge |
| Journey / Categories | Four columns: the step name and one large value. Get in: "Yes", "No" or "Unknown". Act shows the lower score of Interaction and Agent interfaces. The value has the tone of the weakest category. | Cover: one dedicated access status bar ("Get in") and four individual category cards in their category colors, each with its journey step label, score and grade |
| How the score is built | | Page 2: one 100-point bar where every scored category carries its own label and category color, then one row per category with share, percentage, grade and severity-colored points lost |
| Grade scale | | Five bands with a marker at the score, with an accessible label |
| Colors | Green from the second-highest band (75), orange from the third (60), red below. The category colors are the `--color-cat-*` tokens of `packages/ui`. | The same |
| Category that does not apply | Left out of the step value | A row with the reason, for example "the site advertises no API or MCP server" |
| What to fix first, detailed results, panels | | Starts on Page 2 right below the score breakdown, ordered by headline points lost with numbered fix steps and verification commands; `@page` margin boxes draw running headers and pinned footers with page counts (`REPORT_TEMPLATE_VERSION` 4) |

### The OG card

`panelCardSvg` in `og-panel.ts` draws every card. A white panel holds the brand, the domain and the detail. The grade panel holds the grade, the score and a caption. The domain and the score share one baseline. The last line of the detail and the caption share another.

| Card | Detail | Grade panel |
| --- | --- | --- |
| Report 4.0 | The four steps | The grade, the score and "out of 100" |
| Report 4.0, not measurable | The four steps | "No grade", "Not measurable" and the access reason |
| Report 4.0, incomplete | The four steps | "No grade", "Score unavailable" and "The scan did not finish" |
| WebMCP Audit | The four steps | The grade and the score of Agent interfaces, or "Not applicable" or "Not scored" |
| Older report | The date of the report and a note on the earlier method | The grade, the score and "out of 100" |

A domain has one line from 104 to 64 units, or two lines from 60 to 44 units. The break comes after a dot or a hyphen. A longer domain loses its start, because the end names the site.

People read the card as a thumbnail of about 500 pixels wide. No text is smaller than 4 % of the card height (`OG_MIN_TEXT`, 26 units of 630). A test checks the size of every text element in each state and in both locales. A second test checks that each step label and value fits its column with the advance widths of the font file.

A change of the card must raise `OG_CARD_VERSION`. The route serves a stored image of the current version without a new render.

The pages without a scan use a static image for each site (`SHARE_IMAGE_PATH` in `keys.ts`, files in `apps/web/public/images`). Give a new design a new file name, because social sites cache an image by its URL.

A not-measurable scan read a challenge or an error page. The PDF shows the blocker and the one remedy of the report (texts of the `scanner` catalog in the locale of the report), the homepage access facts and "Let agents in, then rescan" on the cover. Page 2 has the category rows with "Not scored" and the robots.txt groups that AI crawlers follow, as robots.txt lines (each line cleaned and bounded on its own). An older report without a blocker or a remedy gets the general texts of the rendering catalog. It has no action plan, no checkpoint tables and no panels: contract 4.0 gives no checkpoint, issue or panel entry behind a failed gate, because they describe the challenge page. `REPORT_TEMPLATE_VERSION` is 3. An incomplete scan shows "Score unavailable".

### Proof of 2026-12-04

Inputs: the 4.0 reports of fallow.tools (96, A), zillow.com (69, C), github.com (88, B, no agent interfaces) and g2.com (not measurable) from the preview stage, in English and Dutch. Production comparison: the production OG image of each site, and the PDF of the 3.2 renderer (the documented port of the Phoenix template) on the production report of each site. The production PDF itself needs a verified e-mail address.

| Check | Result |
| --- | --- |
| PDF of fallow.tools: pages, tagged, structure | 8 pages, tagged. 1 `H1`, 4 `H2`, 8 `H3`, 8 `Table`, 81 `TR`, 4 `L` with 12 `LI` (the journey tiles are an ordered list). The production layout on the same site: 8 pages, 3 `H2`, 5 `H3`, 1 `Figure` (its radar). The old 4.0 PDF: 7 pages, 10 `H2`, no `H3`. |
| PDF of g2.com (not measurable) | 2 pages, tagged: the cover with the gate facts and the remedy, and the category rows |
| OG card at 500 pixels wide | Every text readable: the smallest text is 26 of 630 units, about 10 pixels in the thumbnail (measured on the rendered PNGs of the four sites) |
| Fonts in the PDF (`pdffonts`) | Clash Display and DM Sans subsets only. The old 4.0 PDF also held Helvetica, a system font for the "≥" sign. |
| Requests during the print | 0 |
| Text (`pdftotext`) | Every section in the reading order; no "≥" |
| Hostile text | `packages/rendering/test/report-v4.test.ts` and `og-card-v4.test.ts`: every hostile value in every text field of the four cases (scored, grade C, not measurable, incomplete) gives only template tags and attributes, no reference, no script, no hidden character |

## Badge

The API unit built the badge in pull request 167 (`apps/api/src/badge`), merged into the base. The SVG has only two inputs from data: the score (a number) and the grade from D1. No text of a scanned site reaches it, and `renderBadge` escapes its text. A control character in the grade would make the SVG invalid XML (inferred from `renderBadge`: it escapes markup characters only). The grade comes from the scorer, and D1 holds a letter grade, so this needs a broken row and is not a path for a scanned site. The pull request lists it as a note, not as a defect.

## Browser probe

### Can Browser Rendering keep the egress rules?

No. The plan requires that every request to a user-supplied destination resolves, validates and pins its address (the rule of `lib/outbound-transport`). With Browser Rendering:

- The browser runs at Cloudflare and resolves each host name itself. The Worker sees a URL in `Fetch.requestPaused`, never the address that the browser connects to. A host name can resolve to a public address for the Worker and to a private address for the browser (DNS rebinding), so a check of the URL in the Worker gives no guarantee.
- `outboundByHost` of the binding (changelog 2026-09-21) routes the requests of named hosts through a Worker. A Worker `fetch` also resolves the name inside Cloudflare and cannot pin an address either. It also covers only listed hosts, not every request.
- No CDP command sets the resolver of a remote browser.

What the address space of a Cloudflare browser can reach is not documented. "It cannot reach our network" is a guess, not a guarantee.

### The alternative, measured

A scratch prototype: a SOCKS5 proxy in Node that resolves each host, refuses an address outside the public space and connects to the resolved address. Chromium (the same build) starts with `--proxy-server=socks5://…`, `--proxy-bypass-list=<-loopback>` (Chromium sends loopback traffic around a proxy by default), `--disable-quic`, `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` and `--dns-prefetch-disable`. With a `socks5://` proxy, Chromium sends the host name to the proxy and does no DNS lookup of its own.

Three runs, load average 34 to 37 (measured):

- Each private destination reached the proxy and the proxy refused it: `127.0.0.1`, `localhost`, `localtest.me` (a public name with the address 127.0.0.1), and an image, a `fetch` and a WebSocket to `127.0.0.1`, `10.0.0.1` and `192.168.1.1` from the page. A local HTTP server on 127.0.0.1 counted 0 requests in each run.
- `https://example.com/` loaded through the pinned proxy in 199 to 292 ms in two runs. In the third run the navigation was interrupted (a Playwright error on the navigation); the cause is not known.
- Browser start: 149 to 332 ms. The headless shell is 205 MB on macOS; the Linux build is of the same order (guess).

### Decision

Dropped. The owner decided on 2026-12-03 to drop the browser probe. It is experimental, no score reads its evidence, and it is off in production (`BROWSER_PROBES_ENABLED=false`). The container alternative above needs a second container image of about 200 MB or more and its own Durable Object, and that cost buys no score.

The TypeScript stack has no probe code, no probe table and no report field with probe data:

- Migration `0016_drop_browser_probe.sql` drops `browser_task_runs`, `browser_task_dispositions` and `browser_probe_daily_usage`. The conversion leaves the PostgreSQL tables out.
- The PDF report has no browser task section, and the scan page has no browser task panel.
- Published contracts keep their fields with an empty value, marked as deprecated: `browser_tasks` and `browser_journeys` in API v1 and contracts 2 and 3.2, and the browser fields of the outcome timeline and the benchmark snapshot. Contract 4.0 has no browser field.

The Elixir probe stays until phase 12 of the migration plan, which removes it. The measurements above stay as the record of the decision.

## Fonts

The PDF report uses Archivo for the headings, the scores and the grades, and DM Sans for the text. The OG card of report v3 uses DM Sans only. The OG card of report 4.0 uses Archivo 800 for the domain, the score and the grade, Archivo 700 for the step labels and the brand, and DM Sans for the other text. The site uses the same fonts: Archivo for headings (`--font-display`), DM Sans for text and JetBrains Mono for code. Each font has the SIL Open Font License 1.1, and the files are in the repository. `NOTICE.md` lists each font.

### Archivo

The maintainer chose Archivo on 2026-12-07 (plan `ui-improvements-2026-12`, item 6). It replaced Clash Display, which joined the words of a heading at 18 to 30 px. The ITF Free Font License of Clash Display did not allow the files in the repository, so `pnpm install` downloaded them. Archivo has the OFL, so that download is gone.

- Weight 800 is for the large headings (page titles, the home hero) and for the score and grade figures. Weight 700 is for the other headings. Weight 900 is not used: it is wider and wraps long titles to more lines.
- `packages/ui/src/styles/fonts/archivo/Archivo-Variable.woff2` is a variable file with the weights 700 to 800, the width fixed at 100, and the Latin subset of Google Fonts. The Latin subset has each character of `en` and `nl`.
- `packages/rendering/fonts/` holds a copy of that file for the PDF, and static instances of weight 700 and 800 in TrueType for the OG card. resvg reads TrueType, not WOFF2. `packages/rendering/fonts/README.md` gives the commands that make the files.
- `app.css` declares an `Archivo Fallback` face: Arial Bold with `size-adjust`, `ascent-override` and `descent-override` from the metrics of Archivo, one face for weight 700 and one for 800.
- Archivo and DM Sans use `font-display: optional`. The browser uses the file only when it arrives in a very short period after the first use (about 100 ms in Chromium). Otherwise the document keeps the fallback face, also after a client navigation, and the text does not move. A later full page load can use the file from the HTTP cache. The `/assets/` files have `max-age=0, must-revalidate`, so on a slow network the revalidation can take too long, and the page keeps the fallback face (#324). `packages/ui/scripts/compare-screenshots.ts` serves the Storybook stylesheets with `font-display: block`, so a screenshot does not depend on the timing of a font request. With `swap`, a late Archivo moved the navigation, the score and the grade badge (#309).
- The document head preloads the Archivo file and the DM Sans file (`packages/ui/src/styles/fonts.ts`).

### Checks

- `apps/web/scripts/build-check.ts` fails when the client output does not have each font file of `packages/ui/src/styles/fonts/` with the same bytes, or has another font file.
- `tooling/fonts/test/committed-files.test.ts` fails for each committed font file outside `priv/static` that is not on the allow list of OFL fonts (`tooling/fonts/committed-fonts.ts`), found by its extension or its first bytes. It also fails when a committed file outside `priv/static` holds Clash Display: by file name, by bytes (Git object ID) or as base64. `tooling/fonts/committed-fonts.ts` pins the object IDs and the base64 signatures of the former official files and of the Elixir copy, so the test also runs in the public export. The Elixir copy of Clash Display in `priv/static/fonts/clash-display/` goes with the Elixir code in phase 12.
- `packages/rendering/test/font-data.test.ts` fails when `src/font-data.ts` and the font files differ. `packages/rendering/test/og-card-v4.test.ts` reads the advance widths and the `cmap` of `Archivo-ExtraBold.ttf`.

`packages/rendering/src/font-data.ts` holds the fonts of the PDF and the OG card as base64. It is generated, so Git ignores it. `pnpm install` and `pnpm generate` write it (`tooling/rendering/embed-fonts.ts`), and the Vite plugin `tooling/fonts/vite-plugin.ts` writes it before the tests of `packages/rendering` and `apps/api`.

## Functions and routes

| Function or route | Where | Port of |
| --- | --- | --- |
| `reportModel(report, storedScan)` | `packages/rendering/src/report-model.ts` | `ReportGenerator.report_input/2` |
| `reportHtml({ model, texts, fonts, generatedAt })` | `packages/rendering/src/report-html.ts` | `report.html.heex` |
| `panelCardSvg(card)`, `fitDomain` | `packages/rendering/src/og-panel.ts` | new: the layout of every OG card |
| `ogModel(report)`, `ogCardSvg(model, texts)` | `packages/rendering/src/og-card.ts` | `og_image.html.heex`, for an older report |
| `reportV4Model(report)` | `packages/rendering/src/report-v4-model.ts` | new: the model of both outputs of a report 4.0 |
| `ogCardV4(model, texts)` | `packages/rendering/src/og-card-v4.ts` | `og_image.html.heex`, for report 4.0 |
| `reportHtmlV4(report, options)` | `packages/rendering/src/report-v4.ts` | `report.html.heex`, for report 4.0 |
| `ogPng(svg, fonts)` | `packages/rendering/src/og-png.ts` | the screenshot of `OgImageGenerator` |
| `plainText`, `escapeMarkup`, `safeText` | `packages/rendering/src/text.ts` | `Phoenix.HTML.html_escape/1`, `truncate_details/1` |
| `signDownloadToken`, `verifyDownloadToken` | `packages/rendering/src/download-token.ts` | `Scanning.report_download_token/1`, `verify_report_download_token/1` |
| `reportObjectKey`, `ogObjectKey`, `isPdf`, `isPng`, `sha256Hex` | `packages/rendering/src/keys.ts` | `ReportGenerator.storage_key/1`, the magic checks of `CloudflareBackend` |
| Report workflow `Report` (`requestId`) | `apps/api/src/rendering/reportPipeline.ts`, wired in `RenderServices.ts` | `ReportJob`, `ReportGenerator.generate/2` |
| `printPdf(cdp, html)`, `makeCdp(socket)` | `apps/api/src/rendering/printer.ts`, `cdp.ts` | `Rendering.print_to_pdf/2` |
| `resolveReportDownload(token)` | `apps/api/src/rendering/downloads.ts` | `ReportController.download/2` |
| `ogImage({ domain, scanId, clientIp, holder })` | `apps/api/src/rendering/og.ts` | `OgImageController.show/2`, `get_or_generate/3` |
| `RenderGate` Durable Object | `apps/api/src/RenderGate.ts`, rules in `rendering/gate.ts` | the Oban `reports` queue limit, new |
| `GET /og/scan/:domain` (`?scan_id=`) | API Worker, and the web route `apps/web/src/routes/og/scan/$domain.ts` | `OgImageController` |
| `GET /internal/reports/download` (token in the `x-report-download-token` header) | API Worker | `ReportController.download/2` |
| `GET /:locale/reports/:token` | web route `apps/web/src/routes/$locale/reports/$token.ts` | `ReportController` route |

The renders build the report with `buildV3` of the API unit's builder, which gives the stored public snapshot of the scan precedence (pull request 171 stores it at completion), so a PDF or an image shows the scan as it was.

All text for people comes from `packages/i18n`. The Gettext catalogs have no text of the PDF or the OG card (Phoenix renders both in English only), so the new domain `rendering` holds it in English and Dutch (`packages/i18n/catalog/rendering.json`). `apps/api/src/rendering/texts.ts` builds the texts of one locale; the PDF uses the locale of the report request. The OG image has no locale in its URL and stays English, as in Phoenix.

### The report workflow

| Step | Work | Why a second run is safe |
| --- | --- | --- |
| `load` | Read the request, the scan and an existing report of the scan and the lead. | Read only. |
| `gate/<n>` | A slot of the render gate. The lease covers the three attempts of the render step at their time limit, the waits between them and 30 s (180 s with the defaults). Busy: wait `REPORT_GATE_POLL_MS` and ask again, at most 90 times. Over the daily budget: wait to the next UTC day. | A holder with a slot renews it. |
| `render` | `head` of the key: an object means no render. Else load the stored scan, build the HTML, print with a time limit of 45 s, check `%PDF-` and the size, store create-only with the SHA-256 as metadata. Two more attempts after 5 s and 10 s. | The key comes from the request; the store never replaces an object. |
| `release` | Free the slot. A defect of the render step frees the slot first. | A release of a free slot changes nothing. |
| `complete` | `Scanning.completeReportRequest`: the report row and the completed request in one batch. | The unique index and the status condition. |
| `fail/<reason>` | `Scanning.failReportRequest`: records `failed_at` and the fixed `failure_reason` (`no_slot`, `render_failed`, or `no_report`) when the request is still pending at the current attempt. | Writes only while `status = 'pending'`, `attempt` matches, and `failed_at IS NULL`. |
| `notify` | Sign a token and call `ReportReadyNotifier` with the download path. | The notifier (leads unit) claims the send with `claimReportEmail`. |

The idempotency key is `requestId` for attempt 1 (or an omitted attempt) and `${requestId}:${attempt}` for later attempts. A second start of the same attempt is the same run. A stale run whose attempt no longer matches the row skips with `attempt_replaced`. On an unexpected workflow failure, `Effect.tapError` records `workflow_failed` on a best-effort basis.

## Storage

| Object | Key | Content hash | Lifetime | Delete rule |
| --- | --- | --- | --- | --- |
| PDF report | `reports/<request date>/<request id>.pdf` (the Elixir key, so the converted reports keep their keys) | SHA-256 of the PDF in the custom metadata `sha256` | As long as the report row | With the lead: a privacy delete of a lead deletes the objects of its report rows before the D1 rows (the leads unit; `RenderBucket.remove`). D1 `ON DELETE CASCADE` removes the rows only, so an orphan object can stay; a monthly check can list `reports/` objects without a row. |
| OG image | `og/scan/<scan id>/v<card version>.png` | SHA-256 in `sha256` | As long as the scan | With the scan. A raise of `OG_CARD_VERSION` leaves the old objects; an R2 lifecycle rule on `og/` (for example 180 days) removes them. Proposal, not configured. |

Both live in the private R2 bucket of the scan pipeline (`ScanDocuments`), next to `scans/` and `favicons/`. No object is public: the Worker reads each one and sets the headers. A separate bucket would add a binding and no protection.

When the store of an OG image fails, the route logs `OG image store failed` and still serves the image. The next request renders it again.

### Download by token

- The token: `r1.<report id>.<expiry in Unix seconds>.<HMAC-SHA256, base64url>`, signed with the first secret of `REPORT_DOWNLOAD_SECRETS` (comma separated; each verifies, so a rotation keeps old links valid). A secret under 32 bytes is left out, and the others still work. A token has one spelling: the expiry has no leading zero. Lifetime 7 days, as in Phoenix.
- `resolveReportDownload` answers `ready` with the PDF, `expired` (only after a valid MAC), or `invalid` for a bad token, an unknown report, a missing object or an object that is not a PDF. The answer does not tell which, so a token cannot probe for reports. An R2 failure is an error: the route answers `503`, and the web route shows "Could not load report. Please try again.".
- The PDF response: `application/pdf`, `content-disposition: inline; filename="isagentready-report.pdf"`, `cache-control: private, no-store`, `x-content-type-options: nosniff`, `referrer-policy: no-referrer`. The web route answers a bad link with a page and the status 404 or 410.
- The token travels in the `x-report-download-token` header, not in the path, because Workers Logs and traces store each request URL. The frame still removes a token from a logged path of the old form (`redactPath`).

### Cache rules of the OG image

| Request | Cache-Control | Validation |
| --- | --- | --- |
| `?scan_id=<id>`: a named scan | `public, max-age=31536000, immutable` | The image of a scan never changes. |
| No `scan_id`: the latest scan of the domain | `public, max-age=300` | `ETag: "og-v<card version>-<scan id>"`; `If-None-Match` gets `304`. |
| No completed scan, an invalid domain, a render that runs or is over a limit | `302` to the static image of the site, `public, max-age=60` | |

Named invalidation: a new completed scan of the site. The URL without `scan_id` then resolves to the new scan id, so the `ETag` changes and a cache gets the new image within 5 minutes. The scan page links the URL with `scan_id`, which never needs an invalidation.

## Limits and abuse

| Output | Rate limit | Concurrency | Time per render | One render per input | Worst case a day |
| --- | --- | --- | --- | --- | --- |
| PDF report | A render needs a verified report request: 20 lead requests per client address an hour (scan page unit) and the e-mail verification (leads unit). | 2 browser sessions (`REPORT_RENDER_CAPACITY`) through `RenderGate`; the lease covers every attempt, so a retry keeps its slot | 45 s (`renderTimeoutMs`), then the step fails; 3 attempts | The key per request, create-only, `head` before a render; the workflow key per request | 500 renders (`REPORT_RENDERS_PER_DAY`) × 3 attempts × (45 s + 60 s) = 43.75 browser hours: $3.94 at $0.09 an hour, before the 10 included hours of the month. The 60 s is the idle limit of a session (docs): when `Browser.close` does not arrive after a time limit, the session can stay billed until that limit (guess, not measured at Cloudflare). With the measured session time the day is under 0.2 hours. |
| OG image | 100 `/og/` requests per client address an hour (API bucket of the frame) and 20 renders per client address an hour (`og-render:<address>`) | One render per scan at a time (`RenderGate` named `og:<scan id>`, one holder). The request reads the bucket again after it takes the lock, so a second request does not render a stored image again. | One resvg call; the Worker CPU limit | The key per scan and card version; the lock per scan | 5 000 scans a day (`og-daily` gate) × 0.224 s (the measured maximum CPU at 2400 by 1260 pixels, 2026-12-04) = 19 CPU minutes: $0.08 a month above the included amount, at most (inferred). The gate counts scans, not renders: a scan whose render fails can render again on the same day, inside the limit per address. |

Worst-case cost a day for the two outputs together: about $4 (inferred), and $0 at the present volume. The `og-daily` gate keeps up to 5 000 scan ids (about 195 KB) in one Durable Object; each OG miss reads and writes that value.

## Untrusted text

Every text of a scanned site (the domain, checkpoint names and details with bindings, recommendations) passes two functions before it reaches a PDF, an SVG or a PNG:

1. `plainText(value, bound)` removes C0 and C1 controls, DEL, bidi controls (U+202A to U+202E, U+2066 to U+2069, U+200E, U+200F, U+061C), zero-width and other invisible format characters, fillers that print as nothing (U+034F, U+115F, U+1160, U+3164, U+FFA0, U+17B4, U+17B5, U+1BCA0 to U+1BCA3), variation selectors, the tag characters U+E0000 to U+E0FFF (an invisible copy of ASCII that a text extraction still reads), the byte order mark, surrogates without a pair and the noncharacters that XML does not allow. The braille blank U+2800 counts as white space. It joins white space to one space and cuts the value at its bound with an ellipsis. One pass, which stops at the bound; no recursion. The table is a list of known invisible characters: a character that the list misses can still print as nothing.
2. `escapeMarkup` escapes `& < > " '`. The result is safe as element text and as a double-quoted attribute value in HTML and in SVG.

| Field | Bound (code points) |
| --- | --- |
| domain | 253 |
| category label, checkpoint name | 80, 160 |
| details | 120 for report v3; 600 for report 4.0 so real details stay untruncated |
| recommendation | 600 |

No value of a site becomes a URL, a style, a color or an attribute name. The template makes no link. The print document has the Content-Security-Policy `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'`: no script runs and nothing loads except `data:` fonts. The renderer also fails each request of the page (see "PDF report"), so a mistake in the template still loads nothing. The OG SVG has no `<image>`, no `href` and no external font, and resvg gets only the bundled fonts.

What this does not cover: a PDF viewer can show a URL in the text as a link of its own. The template writes the text of a site as text and makes no link annotation.

## Proof

### Unit tests

- `packages/rendering/test`: the text rules with hostile values (markup, entities, `javascript:`, values of 100 000 characters, controls, bidi and zero-width characters, lone surrogates), the tag and attribute allow list of the PDF HTML and the OG SVG for every hostile value, the CSP, no reference in the output, the fonts as `data:` only, determinism, the PNG size, the token (expiry, rotation, forgery, malformed input), the keys and the font data.
- `apps/api/test/rendering.test.ts`: the report workflow on the in-memory engine and SQLite after a real scan workflow: one render, the request key, the locale `nl`, no second render on a second run or a new engine, an existing object kept, a retried render, a render that always fails (pending request, no object, the slot free), the time limit, the reuse of an existing report, the gate wait, hostile scan text escaped; the download (valid, expired, forged, too long, missing object, not a PDF, no secret); the OG image (one render then storage, fallback for an unknown domain, a scan of another domain and a bad scan id, the lock, the hourly limit).
- `apps/api/test/cdp.test.ts` and `render-gate.test.ts`: the CDP command order, the blocked requests, the byte limit, a CDP error, a closed connection; the gate capacity, renewal, daily budget and release. The gate test found a defect: `Arr.reduce(ends, Infinity, Math.min)` passes the index to `Math.min`, so a busy gate answered a retry after 1 ms. The fix uses a two-argument function.

### Comparison with Phoenix

`packages/rendering/test/parity/oracle.exs` builds four synthetic scans in Elixir, stores them in the test database inside a rolled-back transaction, and writes the scan document, the Phoenix report HTML (`render_report_html/2`, fonts inlined as the Cloudflare backend does) and the Phoenix OG HTML. The bench rendered both sides with the same Chromium and compared (measured, one run):

| Case | Phoenix PDF | New PDF | Words in both | Only Phoenix | Only new |
| --- | --- | --- | --- | --- | --- |
| small | 528 KB, 7 pages, tagged | 365 KB, 6 pages, tagged | 189 of 193 / 191 | `at`, the time of day, `utc` | `status`, `pass` |
| medium | 527 KB, 8 pages | 421 KB, 8 pages | 204 of 208 / 207 | the time of day | `status`, `fail`, `pass` |
| large | 518 KB, 11 pages | 429 KB, 10 pages | 201 of 206 / 204 | the time of day, `...` | `status`, `fail`, `si` (a word cut at the bound) |
| hostile | 532 KB, 8 pages | 421 KB, 8 pages | 213 of 222 / 219 | `safeexe.png` (the bidi override reverses the text), `zero width`, `line one` | `safegnp.exe`, `zerowidth`, `lineone` |

Each difference has a cause in "Deliberate differences". Neither side made a network request (0 attempts, measured with a request listener).

OG image, Phoenix card in Chromium at 1x against the resvg PNG, both 1200 by 630 (measured): the share of pixels with a channel difference above 32 of 255 is 7.5 % (small) and 5.1 % (medium, hostile). Causes: the font (Clash Display against DM Sans), the favicon box that Phoenix draws and the new card leaves out, a smaller radar in Phoenix, and anti-aliasing differences between Chromium and resvg. The layout, the colors, the numbers and the texts match.

### Stack lane

`test/stack/rendering.test.ts` deploys the stack in local workerd with Docker and the local Browser Rendering binding of Alchemy, which drives a real headless Chrome over CDP:

| Test | Proves |
| --- | --- |
| A report request runs from the request to the download | A real scan, a request, a render with one retried step (`RENDERING_TEST_FAIL_FIRST_PRINT`), the PDF through the web route with its headers and size, the download count, no second render on a second start |
| An expired or a forged token | `410` and `404` pages, no PDF, no token in the page |
| A hostile site | `hostile.fixture.test` renders to a PDF with 0 blocked requests and to an OG PNG |
| The OG image | One render, then the same bytes from storage, the cache rules, `304`, the fallback redirect |

The results of the lane are in "Lane results" below.

## Independent review

One review read the change and the Elixir sources without these conclusions. It found no way to put markup, a script, a remote resource or a link into an output, no way to reach a private address, and no way to read a report without a valid token. It found 2 medium and 8 low defects. Each fixed one has a regression test that failed on the code before the fix (`apps/api/test/rendering-review.test.ts`, `packages/rendering/test/text.test.ts`, `download-token.test.ts`):

| Finding | Outcome |
| --- | --- |
| The gate lease (75 s) ended while a retried render still held its session: 4 sessions at capacity 2 | Fixed: the lease covers every attempt |
| Tag characters (U+E0000 to U+E007F) hid text in the PDF that a text extraction reads | Fixed: removed with the variation selectors and the blank fillers |
| Blank fillers (U+3164 and others) could lay out misleading text in a cell | Fixed: removed, the braille blank becomes a space |
| Two OG requests could rasterize one scan twice | Fixed: the request reads the bucket again after the lock |
| The document said a retried print gives the same PDF | Fixed in the document: only the HTML is the same |
| A wrong source for 0.26 s | Fixed in the document |
| A token had more than one spelling (a zero before the expiry) | Fixed: one spelling |
| One short secret turned off every secret | Fixed: only the short secret is left out |
| The OG lock stayed taken when the day was full | Fixed: the lock goes back, and the fallback names the full day |
| An R2 read error showed a bad-link page | Fixed: `503` and "Could not load report" |
| A defect of the render step kept the slot | Fixed: the defect frees the slot |
| The OG `ETag` had no card version | Fixed |
| A session can stay billed to its idle limit after a time limit (suspicion) | Not measured; the worst-case cost now includes it |
| An abandoned request stays pending | Open question 2 |

## Deliberate differences from Elixir

1. **Bidi, control and invisible characters disappear from site text.** Phoenix printed them: a right-to-left override turned `safe(U+202E)gnp.exe` into `safeexe.png` in the PDF (measured above).
2. **No favicon in the PDF or the OG image.** Phoenix loaded `/favicon/<domain>` into the print HTML, a resource chosen by a scanned site. The renderer would have to decode hostile image bytes. The domain stands alone.
3. **The status of a checkpoint is a word and a shape, not a glyph in a color only.** The status column has a header. Phoenix showed `✓`, `◐` and `✗` in a system font.
4. **More document structure.** The domain is an `H1`, each category an `H3`, the profiles a list, the radar a `Figure` with a title.
5. **The PDF and the OG text are in English and Dutch.** Phoenix rendered English for each locale.
6. **The generated date is the date of the request, without a time of day.** The same request gives the same HTML. The PDF bytes still differ between two prints of that HTML, because Chromium writes the print time into the PDF; the stored `sha256` names one print.
7. **The OG image is a PNG of about 135 to 240 KB, not 610 to 750 KB.** Both are 2400 by 1260 pixels. Until 2026-12-04 the new card was 1200 by 630; the audit of that date found the lower density.
8. **The OG card of report v3 uses DM Sans for every text.** The card of report 4.0 uses Archivo ExtraBold (a static TrueType instance of the OFL source) for the domain, the score and the grade, and Archivo Bold for the step labels and the brand. Until 2026-12-07 it used the official OpenType file of Clash Display Bold.
9. **A bad download link gets a page with the message and `404` or `410`.** Phoenix redirected to the home page with a flash message. The web shell has no flash yet. A page of the router would hold the path, so the token, in its head, its router state and its analytics. The route therefore answers with its own document: the message and a link to the home page, styled with the site stylesheet, without a script and without the token. A failed print gets the same document with `503`.
10. **The OG image of the latest scan has `max-age=300`.** Phoenix sent `max-age=3600, s-maxage=86400`, so a shared cache could show the old score for a day after a new scan.
11. **An unknown OG target redirects to the default image** (`302`, `max-age=60`). Phoenix sent the bytes of the default image.
12. **A render has a time limit, a concurrency limit and a daily budget.** Phoenix had the Oban queue and a 30 s timeout of the backend.

## Contracts with other units

| Unit | Contract |
| --- | --- |
| Scan page (pull request 177) | It owns `/:locale/reports/:token` (web) and `/internal/web/report-downloads/:token` (API), with the stub `ReportDownloads.resolve(token): Effect<ReportDownload>`. Fill: `resolve: (token) => resolveReportDownload(token)` from `apps/api/src/rendering/downloads.ts`, with `Scanning`, `RenderBucket` and `DownloadSecrets` from `renderServicesLayer` (`RenderServices.ts`). The exact change of the stub: `resolveReportDownload` fails with `RenderStorageFailed` on an R2 error and with `QueryError` on a D1 error; the union needs `{ state: "unavailable" }` for those, answered with `503` (the review found that a bad-link answer during an outage is wrong). When 177 merges, its web route replaces `apps/web/src/routes/$locale/reports/$token.ts` of this change, and `/internal/reports/download/:token` of `RenderRoutes.ts` goes. The result page links `/og/scan/<domain>?scan_id=<id>`: this change serves it. |
| Site audits (pull request 175) | Its PDF export answers `503` until now. Call `printPdfOnce({ key, html })` with the key `site-audits/<run id>/<generation>.pdf` and the HTML of `toHtml(report)`, from `apps/api/src/rendering/printOnce.ts`, with `renderServicesLayer`. It serves a stored PDF at once, else takes a slot of the render gate, prints within the time limit, checks `%PDF-` and stores create-only. `RenderBusy` (a full gate or day, with `retryAfterSeconds`) maps to `503` with `Retry-After`; `RenderFailed` and `RenderStorageFailed` map to `503`. The audit HTML must load nothing: the printer fails every request of the page. |
| Leads | Start a render after the e-mail verification: `ReportWorkflow` client from `bindReportWorkflow`, `start({ requestId })`. Send the report-ready e-mail: fill `ReportReadyNotifier.notify` (the download path is in the argument) and claim the send with `Scanning.claimReportEmail`. Until then the step logs. A lead delete removes the objects of its reports (`RenderBucket.remove`). |
| API | The renders read a stored scan with `loadStoredScan` and build the report with `projectionBuilder` (`apps/api/src/reports/builder.ts`): no benchmark rates, so a retry gives the same report. |
| ETL | Copy the converted PDFs from Tigris to R2 under the same keys (`reports/<date>/<id>.pdf`), and add the `sha256` metadata. |
| Scan pipeline | A new fixture site `hostile.fixture.test` in `apps/scan-runner/src/fixtures/fixtureSites.ts`. |

New resources and bindings: the Browser Rendering binding `BROWSER` on the API Worker, the Durable Object `RenderGate`, the workflow `Report`. New configuration: `REPORT_DOWNLOAD_SECRETS` (secret), `REPORT_RENDER_CAPACITY`, `REPORT_RENDERS_PER_DAY`, `REPORT_GATE_POLL_MS`, and the lane-only `RENDERING_TEST_HOOKS` and `RENDERING_TEST_FAIL_FIRST_PRINT`. New routes: `GET /og/scan/:domain` and `GET /internal/reports/download` (token in the `x-report-download-token` header) on the API Worker; the test routes `/internal/test/report-requests…` exist only in a test stage with `RENDERING_TEST_HOOKS=1`.

## Preview stage run

No Cloudflare credentials were in the environment. These commands verify the Cloudflare side:

```sh
export CLOUDFLARE_API_TOKEN=…   # scopes: workers_scripts, d1, containers, cloudchamber, browser rendering
export CLOUDFLARE_ACCOUNT_ID=…
export REPORT_DOWNLOAD_SECRETS="$(openssl rand -hex 32)"
export RENDERING_TEST_HOOKS=1 ALCHEMY_TEST_STAGE=rendering-proof
tools/deploy/bin/stack-deploy --stage rendering-proof --yes
API=<apiUrl from the deploy output>
curl -s -X POST "$API/api/v1/scan" -H 'content-type: application/json' -d '{"url":"https://example.com"}'
# wait until GET $API/api/v1/scan/example.com is completed, then read its id as SCAN_ID
curl -s -X POST "$API/internal/test/report-requests" -H 'content-type: application/json' \
  -d "{\"scanId\":\"$SCAN_ID\",\"email\":\"owner@example.org\",\"locale\":\"en\"}"
curl -s "$API/internal/test/report-requests/<requestId>"          # status, prints, token
curl -s -o report.pdf -H "x-report-download-token: <token>" "$API/internal/reports/download" && pdfinfo report.pdf
curl -s -D - -o og.png "$API/og/scan/example.com"
ISAGENTREADY_ENV=preview tools/deploy/bin/stack-destroy --stage rendering-proof --yes
CF_SEND_TELEMETRY=false ISAGENTREADY_ENV=preview pnpm exec varlock run -- \
  node_modules/.bin/cf containers images delete <the image of the stage>
```

Measure there: the session time of a print (`X-Browser-Ms-Used` is not sent on a CDP session; read the browser hours of the account the next day), the OG CPU time in Workers Logs, and the `Report` workflow steps in the dashboard.

## Open questions

1. **Browser probe.** Resolved on 2026-12-03: the owner dropped the probe. See "Browser probe".
2. **A report that fails three renders, or that finds no gate slot in 90 questions.** Resolved on 2026-12-24: migration `0021_report_request_attempts.sql` adds `attempt`, `failed_at`, and `failure_reason` to `report_requests` without changing the `status` constraint. The report workflow records `no_slot`, `render_failed`, `no_report`, or `workflow_failed` on failure. When the visitor requests the report again for the same scan, `requestReport` advances `attempt` up to `MAX_REPORT_ATTEMPTS` (3) and clears `failed_at` and `failure_reason`, and verification starts the workflow with the new attempt number. There is no retry cron job and no failure e-mail.
3. **Font licence.** Resolved on 2026-12-03: the owner keeps Clash Display, and the repository holds no copy of its files. The licence allows the web font and the PDF embedding; it does not allow redistribution through a repository. See "Fonts". The Elixir copy in `priv/static/fonts/clash-display/` goes with the Elixir code in phase 12. Changed on 2026-12-07: the maintainer chose Archivo (OFL) for the headings, and the install-time download of Clash Display is gone.
4. **R2 lifecycle** for old OG versions: 180 days on `og/` (proposal).
5. **The OG image of other pages.** Only the scan pages have a dynamic image; the other pages use the static image of the site.

## Lane results

Measured on 2026-12-02 on the shared machine:

| Run | Result | Time | Load average |
| --- | --- | --- | --- |
| `test/stack/rendering.test.ts` alone | 4 of 4 pass | 112 s (deploy, scans, renders, destroy) | 81 |
| `pnpm test:stack` (scan, D1 batch and rendering files) | 26 of 26 pass | 279 s | 40 to 50 |

Two defects showed only in the lane, and the lane now covers both:

1. The API Worker imported the Paraglide message functions, whose runtime reads `import.meta.env.SSR`. The Worker bundler does not define it, so the Worker did not start. `apps/api/src/rendering/texts.ts` now reads `catalog/rendering.json`.
2. A static import of `index_bg.wasm` broke the stack evaluation in Node. The Worker now imports the module at the first OG render.

## Reproduce the measurements

- PDF: render each size with `reportHtml` and `reportFonts`; launch the Chromium headless shell; for each of 5 runs open a page, route every request to `abort`, `setContent`, wait for `document.fonts.ready`, `page.pdf` with A4, no margin, backgrounds, `tagged: true`; record the times; read `pdfinfo`, `pdffonts`, `pdfinfo -struct` and `pdftotext`.
- Phoenix comparison: run the oracle (command in the script header), then render each `*.report.html` and the new HTML of the same `*.scan.json` (`decodeStoredScan`, `buildV3`, `reportModel`, `reportHtml`) with the same Chromium; compare the word sets of `pdftotext`. Render `*.og.html` at 1200 by 630 and 1x, render `ogCardSvg` with `ogPng`, and count the pixels with a channel difference above 32.
- OG timing: 25 calls of `ogPng` on the card of the medium scan with `process.cpuUsage`; 5 Chromium sessions that screenshot the Phoenix card at 2x.
- Bundles: esbuild `--bundle --minify --platform=browser` of an entry that exports `ogCardSvg`, `ogModel` and `ogPng` (resvg external), of `satori`, and of `pdfkit`; `gzip -9` for the gzip size.
- pdfkit: the large report as structured text rows in a tagged `PDFDocument`, 10 renders.
- Probe: the SOCKS5 prototype of "Browser probe" with a local HTTP server on 127.0.0.1 that counts requests.
