# Free SEO tools

## Purpose

Free tool pages target long-tail searches such as "robots.txt tester". Each tool does one check well. Each tool sends the visitor to the full scan.

## Pages

- `/:locale/tools` lists every tool as a `nav_card`.
- `/:locale/tools/robots-txt-tester` tests robots.txt rules against AI crawlers.
- `/:locale/tools/llms-txt-generator` drafts an llms.txt file.
- `/:locale/tools/structured-data-validator` checks the JSON-LD on a page.

`IsagentreadyWeb.ToolCatalog` holds the path and the copy of each tool. The index, the sitemap and the tool pages read it. A new tool needs one catalog entry, one route and one LiveView.

`IsagentreadyWeb.ToolPage` holds what every tool page shares: the WebMCP Audit redirect, the SEO metadata (`WebApplication` and `BreadcrumbList`), the full scan call to action and the rate limit copy. `Isagentready.Tools.Target` parses the domain or URL input for every tool with the scan URL rules.

Navigation shows "Tools" in the Resources group and in the footer. WebMCP Audit does not show it. Both tool pages redirect WebMCP Audit visitors to the same path on isagentready.com, so the WebMCP Audit host has no orphan copies.

## robots.txt tester flows

### Fetch mode

1. The user enters a domain or a URL, and an optional path.
2. `RobotsTester.parse_target/1` checks the input with `Scanning.validate_scan_url_format/1`.
3. `RateLimit.check_tools/2` spends one unit from the session bucket and one from the IP bucket.
4. The LiveView fetches `/robots.txt` in `start_async`, through `Isagentready.Scanning.Fetcher.fetch_text/1`. The same task evaluates the file with `RobotsTester.evaluate_bounded/3`.
5. The page shows one row per crawler: access, matched group and deciding rule. The source line names the fetched host, for example `www.example.com/robots.txt`.
6. A call to action starts the full scan for the domain without `www.` through `Scanning.initiate_scan/2`.

If the user leaves the path blank, the tester uses the path from the URL. If there is no path, it tests `/`.

### Paste mode

1. The user pastes robots.txt text (64 KB at most) and an optional path.
2. `RateLimit.check_tool_pastes/2` spends one unit from the paste buckets.
3. The LiveView evaluates the text in `start_async` with `RobotsTester.evaluate_bounded/3`. It makes no request.
4. The page shows the same table. The call to action links to the home page scan form.

## Decisions

- The tester reuses the scanner parser and matcher in `Scanning.Checkers.Helpers`. The tool and checkpoint 1.2 always give the same verdict.
- The crawler list is `DiscoveryChecker.ai_user_agents/0`. The tester does not keep its own list.
- `Helpers.effective_robot_rule/2` returns the deciding rule. The longest match wins. An equal match goes to `Allow`. No match means an implicit allow.
- `Helpers.robot_group_for_agent/2` picks the group: exact token, then a case-insensitive token, then `*`.
- Free-tool fetches have their own Hammer buckets: `tool_fetches_per_session_per_hour` (30) and `tool_fetches_per_ip_per_hour` (120). Without a session, only the IP bucket counts.
- Pastes have wider buckets, because they make no request: `tool_pastes_per_session_per_hour` (120) and `tool_pastes_per_ip_per_hour` (600).
- The parser does constant work per line. Agents that share the same groups share one rule list. The parser reads only the first 500 KiB of a file, like Google and RFC 9309.
- Evaluation runs in a separate task with a 5 second budget. The LiveView process never parses a file itself.
- robots.txt applies to one host. The result names the fetched host, with `www.` when the input had it. Only the scan call to action drops `www.`.
- Tests inject a fetcher through `config :isagentready, :robots_tester_fetcher`.
- The tester page has `WebApplication` and `BreadcrumbList` JSON-LD. The index has an `ItemList`. The root layout adds hreflang links.

## Edge cases

- HTTP 4xx: the page says there is no robots.txt. RFC 9309 then allows every path, so every crawler shows "Allowed".
- HTTP 5xx: the page shows an error. Crawlers treat a server error as a full block.
- An HTML body with status 200: the page shows an error, because the file is not robots.txt.
- A network failure, a DNS failure or a blocked private address: the page says the site is unreachable.
- Pasted text over 64 KB or empty text: the form shows an error.
- An evaluation over the time budget: the page asks for a shorter file.
- A `www.` domain: the tester fetches and names the host as entered. The scan call to action uses the domain without `www.`.

## llms.txt generator flows

### Manual mode

1. The user fills the site name, the summary, the optional details and the sections.
2. Each change calls `LlmsTxtGenerator.render/1`. The page shows the result and updates it as the user types.
3. The user copies the result or downloads it as `llms.txt`.

Manual mode makes no request and spends no rate limit.

### Prefill mode

1. The user enters a domain.
2. `Target.parse/1` checks the input. `RateLimit.check_tools/2` spends one unit from the free-tool fetch buckets.
3. `LlmsTxtGenerator.draft/3` runs in `start_async`. It reads, through the fetcher:
   - the homepage, for the title and the meta description,
   - `/llms.txt`, to find an existing file,
   - `/robots.txt` and the sitemap, for the links.
4. The page fills the fields. The user can edit them as in manual mode.
5. If the site has an llms.txt, the page shows it and says so.
6. A call to action starts the full scan for the domain.

## Structured data validator flows

### Fetch mode

1. The user enters a page URL.
2. `Target.parse/1` checks the input. `RateLimit.check_tools/2` spends one unit from the free-tool fetch buckets.
3. `StructuredDataValidator.fetch_html/2` reads the page in `start_async`. `validate_bounded/2` then validates it.
4. The page shows one card per JSON-LD block, and a call to action for the full scan.

### Paste mode

1. The user pastes HTML or JSON-LD (256 KB at most).
2. `RateLimit.check_tool_pastes/2` spends one unit from the paste buckets.
3. Input that starts with `{` or `[` is one JSON-LD block. Other input is HTML, and each `application/ld+json` script is one block.
4. The page shows the same cards. It makes no request.

## llms.txt generator decisions

- The output follows llmstxt.org: an H1 with the site name, a blockquote summary, optional details and H2 sections with link lists.
- The site name is required, because the format starts with an H1. Without it, the page asks for a name and shows no output.
- Name and summary stay on one line. Details and sections keep their Markdown.
- The sections field is Markdown. The user edits the headings and the links directly, so the tool does not need a form per link.
- The name comes from `og:site_name`, else from the first part of `<title>`, else from the domain. The summary comes from the meta description, else from `og:description`.
- Sitemap links reuse the scanner: `DiscoveryChecker.sitemap_urls/2` gives the candidate URLs and `ResponseAuthenticity.parse_sitemap/1` parses the XML without DTDs.
- The generator reads at most 3 sitemap candidates and 2 child sitemaps of one index. It keeps at most 30 same-origin links.
- One draft can make about 12 requests. All of them share one budget of 20 seconds, so a slow site cannot hold the page.
- Remote text can use any encoding, and the 64 KB cut can split a character. The generator replaces invalid UTF-8 with U+FFFD before the text goes to the browser, because LiveView cannot send invalid UTF-8.
- URLs one level deep go to a "Pages" section. Deeper URLs go to a section named after the first path segment. The link title comes from the last path segment.
- The site root is not a link, because the H1 names the site.
- `DiscoveryChecker.valid_llms_txt?/3` decides if an existing file passes checkpoint 1.4. The page says when a file exists but fails that check.
- The download is a `data:` link with the `download` attribute. It needs no JavaScript and no server endpoint.
- Tests inject a fetcher through `config :isagentready, :llms_txt_generator_fetcher`.

## Structured data validator decisions

- The validator reports the scanner rules only. It adds no new rules.
- `HtmlMetadata.json_ld_scripts/1` finds the blocks. `HtmlMetadata.flatten_schema_entities/1` finds the Schema.org entities, with `@graph` expanded.
- `StructuredDataChecker.missing_required_properties/1` and `empty_required_properties/1` give the issues. Checkpoint 2.6 uses the same functions. Two nodes of one type in a block are valid and give no issue.
- A block that does not parse shows the line, the column and the parser message. The other blocks still show their results.
- A block without a Schema.org `@context` shows a warning, because the scanner skips it.
- Validation runs in a separate task with a 5 second budget.
- Tests inject a fetcher through `config :isagentready, :structured_data_validator_fetcher`.

## Shared rate limits

All three tools spend from the same buckets. A fetch spends from `tool_fetches_per_session_per_hour` and `tool_fetches_per_ip_per_hour`. A paste spends from `tool_pastes_per_session_per_hour` and `tool_pastes_per_ip_per_hour`. The limit message names the free tools, not one tool.

## llms.txt generator edge cases

- An unreachable homepage or a blocked private address: the page says the site is unreachable.
- A homepage with a status other than 200: the page shows the status.
- No sitemap: the page says so, and the sections field stays empty.
- A redirect, for example from `example.com` to `www.example.com`: the generator reads llms.txt, robots.txt and the sitemap on the final origin.
- An existing llms.txt over 64 KB: the page shows the first 64 KB.
- A Latin-1 or windows-1252 page or llms.txt: each invalid byte shows as U+FFFD.
- A draft over the time budget: the page says the site took too long to respond.

## Structured data validator edge cases

- HTML without JSON-LD: the page says that it found no JSON-LD.
- A response that declares a non-HTML content type, such as JSON: the page shows an error.
- An empty paste or a paste over 256 KB: the form shows an error.
- A validation over the time budget: the page asks for a smaller input.
