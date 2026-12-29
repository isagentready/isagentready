# MCP App views

`packages/mcp-app` holds the views that an MCP Apps host shows in an iframe. There are two views:

- The scorecard, version 2: `ui://isagentready/score-report-v2.html`. It shows the result of one tool call.
- The app view: `ui://isagentready/app-v1.html`. A person opens it from the sidebar or from a tab of a conversation.

| Part | Files |
| --- | --- |
| The bridge client | `src/bridge.ts` |
| The scorecard | `src/scorecard/` |
| The app view | `src/app/` |
| The code that both views use | `src/config.ts`, `src/dom.ts`, `src/format.ts`, `src/size.ts`, `src/values.ts`, `src/tokens.css` |
| The HTML for the Worker | `src/views.ts` and the generated `src/views.json` |
| The build | `scripts/views.ts`, `scripts/build.ts`, `scripts/vite-plugin.ts` |
| The fake host | `fake-host/` |

The browser code imports no Effect. A lint rule refuses the import.

## The build

`scripts/build.ts` bundles and minifies the script and the style of each view with esbuild. It writes one HTML string for each view to `src/views.json`. Git ignores this file. `pnpm install` and `pnpm generate` write it. The Vite plugin writes it before the tests of `packages/mcp-app` and `apps/api`.

The HTML has one slot for a JSON config. The Worker fills the slot for each request with the base URL of the site and the texts in `en` and `nl`.

## The bridge client

`connectBridge` speaks the MCP Apps protocol `2026-01-26`: JSON-RPC over `postMessage`.

- `parentPort` accepts a message only when `event.source` is the parent window. Another window can also post to the view, so do not loosen this check.
- The client sends `ui/initialize`. `ui/notifications/initialized` is the first message after the answer. This step has no timeout, so a slow host can still connect. When the host answers with an error, the client calls `onRefused`. `reconnect` then sends `ui/initialize` again.
- `callTool`, `openLink` and `updateModelContext` give a `BridgeReply`: a value, or a failure with a `kind`. They never reject.
- A tool call ends after 30 seconds, or after the time that the caller gives. A model context update ends after 10 seconds. `openLink` has no timeout, because the host can ask the user first.
- The client ignores an answer that arrives after the timeout. An answer of another shape gives the failure `malformed`. Arguments that `postMessage` cannot copy give the failure `not_sent`.
- The client does not compare the protocol version of the host with its own version. A host with a newer version can still show the view.
- `ui/resource-teardown` ends the connection. Each open request gives the failure `closed`, and later notifications do nothing. The client still answers a `ping` and a second teardown.
- `openLink` checks the capability `openLinks`. The other two requests check no capability: the stable protocol has none for the model context, and a host can support a method that it does not announce. A host without support answers with an error, and the client gives the failure `refused`.

The package does not use the SDK `@modelcontextprotocol/ext-apps`. Measured on 2026-12-22 with version 2.2.0 and esbuild: a minimal view with the SDK is 220 KB minified (59 KB with gzip). The complete scorecard is 17 KB (7 KB with gzip). The size limit of a host is not known. The license of the SDK (MIT, in transition to Apache-2.0) is not the reason.

## The app view

The variable `MCP_APP_ENABLED` turns the app view on. The default is off. With the variable off, the server has no entry tool and no resource of the app view, and no public document names them. `apps/api/test/mcp-app-view.test.ts` checks this.

With the variable on, the tool list has two entry tools. Both open the same resource:

| Tool | Entry point (`_meta["openai/ui"].entrypoints`) |
| --- | --- |
| `open_scanner` | `global` |
| `open_scanner_in_chat` | `thread` |

An entry tool takes no arguments, reads no data and starts no scan. Its text is for a client that shows no views.

The view has four screens:

- **Home** has the address field and the sites that the person opened in this instance.
- **Report** shows the report of one domain, or its state: loading, not found, failed, incomplete or not measurable.
- **Progress** shows a scan that runs, or how it ended without a report.
- **Compare** has two address fields, and then the comparison of the two sites, its progress, or the reason that there is none.

| Module | Task |
| --- | --- |
| `app.ts` | Connects the bridge, the state and the screens |
| `state.ts` | The state: the screens from Home to the current one, and the opened sites |
| `report.ts` | Reads a tool result into the data of a screen |
| `scan-flow.ts` | Starts a scan and shows its phases |
| `scan-watch.ts`, `scan-shell.ts` | The reads and the timers of a wait for a scan |
| `comparison.ts`, `compare-flow.ts` | Read the result of a comparison, and wait for its scans |
| `model-context.ts` | Writes the text for the assistant |
| `home.ts`, `report-view.ts`, `scan-view.ts`, `compare-view.ts`, `ui.ts` | Draw a screen |

Rules of the view:

- All data comes from the tools of the server, through the host. The view shows each number as the tool gives it, and computes no score, percentage or grade.
- Each text of a scanned site goes into the page as `textContent`, never as HTML.
- The view asks for report contract 4.0. When the tool answers with the reason `report_contract`, the view asks for contract 3.2. A scan of an older methodology then shows without categories.
- A scan starts only after a click on a button with the word "Scan". The Enter key in the address field reads the report.
- The state is in memory only. The view writes no storage and no cookie.
- Each request has a number. The view ignores an answer to an earlier request, and an answer for a screen that is gone. A screen that is gone sends no request.
- An answer that lacks a part of a report is an error. This includes a category with a score and no checks. An empty list then never means "no issues" by accident.
- A report or a state of another site than the one of the request is an error. `www.example.com` and `example.com` are the same site, as on the server.
- When the host refused the connection, the next request of the person asks for it again. A request waits 30 seconds for the connection, and then shows an error. A slow host can still connect after that.
- A host can send a report to the view. That report can lack checks or have another language, so the view takes only its domain, also from an incomplete report, and reads the report itself.
- The language comes from the locale of the host context. Without one, the view uses `openai/locale` of the call that opened it, and then English. A report in another language than the view stays on the screen until the view has read it again. When that read fails, the report stays. The open rows and the place of the focus stay too.
- The address field is no `form`. A host gives the iframe no `allow-forms`, and the browser then drops the submit event.
- "Back" and Escape go to the screen before. The focus goes to the heading of the new screen. One polite live region announces a result.
- The view moves the focus only when it has the focus. The person can type in the text field of the host.

A tool error has its reason in `_meta["io.isagentready/error"]`:

| `code` | Meaning | Extra field |
| --- | --- | --- |
| `rate_limited` | The scan quota or the burst limit refuses the scan | `retry_after_seconds` |
| `invalid_url` | The scanner refuses the address | |
| `report_contract` | The latest scan has only a report of contract 3.2 | |

### The flow of a scan

1. The view calls `scan_website`. The tool gives the stored report when the site had a scan a short time ago. The view then shows that report with its time.
2. While the scan runs, the view reads `get_scan_results`. It waits 4 seconds between an answer and the next read.
3. After 120 seconds the view tells that the scan takes longer than normal.
4. The view stops the reads 5 minutes after the click, after 3 bad answers in a row, at the teardown and when the person leaves the screen. "Check again" starts the reads again, for 5 minutes. It starts no scan.
5. The host can send a report of a site while the person waits for a scan. The view then keeps the scan on the screen.

A tool error with a `code` shows a text of the view, in the language of the person. A timeout of `scan_website` does not mean that no scan runs. The view then reads the report and starts no second scan. When the host does not connect in 30 seconds, the view starts no scan and tells that.

### The flow of a comparison

1. The person gives two addresses and clicks "Scan and compare". The view calls `compare_websites`. This tool starts a scan for each site without a scan of the last hour, so the button has the word "Scan".
2. While a scan runs, the view polls `get_comparison_results`. That tool is read-only and starts no scan. The limits are the same as for one scan.
3. When both scans finish, `get_comparison_results` returns the comparison and the view renders it automatically without a second click. If a scan fails or has no result, the view names the unfinished site and offers "Scan both again".
4. An answer without a score of a site or without the areas is an error.
5. When the server compares no numbers, the view shows the reason and no gap. "Scan both again" is not there for a site without a score, because a new scan gives it no score.

The view shows the five evidence areas of the tool, the largest difference first. It computes no gap and no difference.

### The text for the assistant

The view sends one text block with `ui/update-model-context` when the screen changes. The block has the fields of the report or of the comparison that is on the screen, in at most 1200 characters. Its `openai/title` is the domain. The list of blocks is empty on a screen without a result.

The text has no evidence, detail or other text of the scanned site, because such a text can hold an instruction for the assistant. The view never sends `ui/message`.

When the host does not accept a text, the view sends it again after 2 seconds, three times at most. A newer text ends these repeats, also when it is equal to an older one. A host that answers `Method not found` gets no repeat.

The resource metadata has `csp.resourceDomains` with the origin of the site, for the favicons. It has no `connectDomains`. The bottom of the page stays free, because ChatGPT keeps its composer over the view in fullscreen.

The app view is not verified in ChatGPT. The tests use the fake host.

## The fake host

`fakeHostPage` of `@isagentready/mcp-app/fake-host` gives a page that acts as a host for one view. The iframe has the sandbox `allow-scripts` and the content security policy of the specification, with the `resourceDomains` of the setup. A strict host sends nothing before `ui/notifications/initialized`. The setup gives the tool result, the host context, the capabilities and the answer to each request, with a delay or without an answer. A `sequence` gives each call its own answer.

`test/fixtures/tool-results.json` holds one recorded tool result for each state, for domains of the product only. `apps/api/test/mcp-view-fixtures.test.ts` fails when a field of the current results is not in the recording, or the reverse. The header of that test has the command for a new recording.

To look at each state in a browser, run this command and open the file that it prints. A toolbar selects the state, the theme and the width.

```bash
pnpm --filter @isagentready/mcp-app fake-host
```
