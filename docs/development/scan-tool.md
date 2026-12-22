# One scan from the command line

`pnpm scan` runs one scan with the local TypeScript scanner. It replaces `mix isagentready.scan_url`. It needs no database and no queue, and it stores nothing.

```bash
pnpm scan https://example.com                        # The summary of the Mix task
pnpm scan https://example.com --json                 # The full result as JSON
pnpm scan https://example.com --out /tmp/scan.json   # The summary, and the full result in a file
pnpm scan https://example.com --methodology 2026-10-30
```

`--min-grade <grade>` makes the command exit with code 1 when the score is below the minimum score of that grade. The grades are the grade bands of the current methodology. A scan without a score also exits with code 1. The weekly "Self-scan" workflow (`.github/workflows/self-scan.yml`) uses this flag for `https://isagentready.com`.

```bash
pnpm scan https://example.com --min-grade A
```

`--min-score <n>` does the same with a number from 0 to 100. For a page scan, use `--min-page-score <n>`. The command prints the result first, then it checks the minimum. A scan without a score does not reach any minimum, also not 0.

```bash
pnpm scan https://example.com --min-score 85
pnpm scan https://example.com/docs/start --page --min-page-score 85
```

`--json` together with `--out` writes the file and prints only the JSON. The logs of the scan go to the error output. When a command fails, pnpm adds an error line to the standard output. For a program that reads the output, use `pnpm --silent`:

```bash
pnpm --silent scan https://example.com --json --min-score 85 > scan.json
```

## A site on a private network

The command refuses a private or loopback address. `--allow-private-network` accepts it, for example for a preview in a CI job:

```bash
pnpm scan http://localhost:3000 --allow-private-network
```

- The flag exists only in the local tool. The command prints a warning on the error output.
- The flag trusts one address: the address of the host in the URL. The scan can send requests to each port of that address. The transport refuses a redirect or a link to another private address.
- The system resolves the host, so `localhost` and the names of the hosts file work. When the host has more than one address, the scan uses the first address that accepts a connection.
- The transport still checks the certificate of an `https` site. A self-signed certificate fails unless the system trusts it.
- Scan only a site that you trust. The answer of the site decides which URLs the scan requests.

## One page

`--page` scans the URL as one page. The scan runs only the checkpoints with the scope `page`, and it prints the page score, without a letter grade:

```bash
pnpm scan https://example.com/docs/start --page
pnpm scan https://example.com/docs/start --page --json
```

- The page score is a proposal. Only the local tools show it. See "The page score" in [page-scans.md](../architecture/page-scans.md).
- A page that the scanner cannot reach has no score. The first line then shows the outcome and its reason, for example `Page score: not_measurable (access_error)` for a 404.
- `--page` needs a methodology with checkpoint scopes: `2027-01`, the default.
- A page score has no grade, so the command refuses `--page` together with `--min-grade`. Use `--min-page-score`.
- `--json` and `--out` give the page result: the target, the two URLs, the score, and the evidence categories with their page checkpoints. This form is not a public contract.

### Measure the page score rule

`pnpm page-score:measure` runs the rule on the home page of each scan recording in a folder. It replays each recording two times under the current methodology: as a site scan and as a page scan.

```bash
pnpm page-score:measure /path/to/recordings --out /tmp/page-scores.json
```

The console shows Markdown tables with totals and statistics. It shows no site name:

- the outcomes of the site scans and the page scans;
- the distribution of the site score, of the page score, and of the alternative rule without Access and discovery;
- the rank correlation (Spearman) of both rules with the site score;
- for each category, the number of scored pages and the number of pages with 100 percent.

A gap is a request of the scan that the recording does not hold. A recording of an older scanner has no second fetch of a home page that failed. The first answer of the page then stays.

The command compares the `Accept` header of each request with the recording. `parity:scan` does not. Without that comparison, the replay gives the recorded Markdown answer to the second fetch of the page, and a site that failed gets a score.

The recordings are home pages. The measurement does not show how the score behaves on a page below the root.

The values of each recording go to `--out`. They are site data, so the command refuses a path in the repository and a symbolic link.

## What it runs

The command runs `scan` of `packages/scanner` with the fetcher of the scanner, on the pinned transport of `lib/outbound-transport`, through the adapter of the scan runner (`apps/scan-runner/src/scan/transportAdapter.ts`). This is the code of the scan runner container.

- Without `--allow-private-network`, the transport refuses private and loopback addresses. The command checks the URL first, as `Scanning.validate_scan_url/1` does. A private or loopback address stops the command with "Cannot scan local or private addresses". A malformed URL stops it with "Please enter a valid domain". The Mix task skips this check and prints the score of an empty page.
- A DNS failure passes the check. The page fetch then fails with `nxdomain`, and the command prints `Scan failed for <url>: {:fetch_failed, nxdomain}`, as the Mix task does.
- The transport trusts the system certificate store and the bundled store of Node together. On macOS, the system store alone misses intermediate certificates that some sites do not send.

The summary has the lines of the Mix task: the overall score and grade, each applicable profile, each category, and each checkpoint that fails or is partial.

## Live check

On 2026-12-02, `pnpm scan` and `mix isagentready.scan_url` (in Docker) scanned 20 public sites. Both scans of each site ran within the same minute, one site at a time, with 20 s between sites. The results stay outside the repository.

| Measure | Sites |
| --- | --- |
| Scans that completed, in both | 20 of 20 |
| Same overall score | 20 of 20 |
| Same grade | 20 of 20 |

The field differences have these causes:

| Cause | Sites | Checkpoints |
| --- | --- | --- |
| A random value: the path of the soft-404 probe | 18 | 1.13 (bindings only) |
| Live content: two requests got other pages or other text | 4 | 2.9, 3.1 and others; one site served another language |
| Representation: a character count | 1 | 3.1 |
| Elixir defect: whitespace in code | 1 | 4.28 |

To separate live content from a difference of the port, the Elixir recorder recorded the 6 sites with a difference outside 1.13, and `pnpm parity:scan` replayed them. On the same inputs, 4 sites have no difference, one site has a character count that differs by 1 (3.1, the grapheme rule of the foundation), and one site has a difference in 4.28:

- The page shows an install command in highlighted code, with each space in its own element. A synthetic example: `<pre>pip<span> </span>install<span> </span>example</pre>`.
- Floki drops a text node that holds only whitespace. The Elixir checker reads `pipinstallexample` and finds no install command.
- parse5 keeps the text node, as a browser does. The port finds the install command and gives `partial` (3 points) in place of `fail`.

This is a defect of the Elixir scanner. The port keeps the browser text.

## Time and memory

The 20 largest pages of the golden set replayed with the complete scan (3 runs each, the fastest run counts, load average 23 to 35 from other work on the machine):

- The complete scan took 0.5 s to 1.2 s of CPU time for pages of 1 MB to 1.5 MB. Pages over the body limit of 2 MB took 60 ms to 75 ms: the fetcher stops at the limit.
- The peak resident memory of the process was at most 513 MB. That process also held the replay and its recordings: see "Memory of the scan runner".
- The slowest checker took 457 ms of CPU time (discovery). No checker took more than 2 s of CPU time on a page.

One recording of the golden set took 2 s of CPU time in the agent protocols checker during the comparison. A profile showed that the replay spent this time on the hashes of recorded bodies, not in the checker. `perf(outbound-transport): read each body file of a recording once` removes this cost: the same run takes 26 ms to 63 ms.

## Memory of the scan runner

The scan runner container has the instance type `basic` (`apps/scan-runner/src/runtime.ts`): 1/4 vCPU, 1 GiB of memory and 4 GB of disk (Cloudflare Containers limits). It builds from `RUNNER_IMAGE` (`apps/scan-runner/src/containerSettings.ts`): `node:22.23.5-slim`, pinned by digest.

Measured on 2026-12-02 with the 20 largest pages of the golden set, one fresh process per page, Node 26, load average 30 to 60:

| Measure | Value |
| --- | --- |
| Process before the scan (tooling, replay and its recordings) | 164 MB to 183 MB |
| Process peak after the scan, default heap limit | 235 MB to 494 MB |
| Largest growth during one scan | 324 MB |
| parse5 tree of the 3 largest pages | 3.7 MB to 9.5 MB |
| Scanner tree of those pages | 3.3 MB to 8.9 MB |
| Tree index of those pages | 0.1 MB to 0.3 MB |

The live data of a scan is small: the page text (at most 2 MB), two trees of at most 10 MB and the index. Most of the growth is garbage that V8 has not collected yet: the default heap limit of a host with much memory lets the heap grow. With a heap limit, the three pages with the largest growth gave:

| `--max-old-space-size` | Result | Process peak |
| --- | --- | --- |
| 256 MB | Complete | 328 MB to 371 MB |
| 128 MB | Complete | 304 MB to 341 MB |
| 64 MB | Out of memory | |

So one scan needs less than 128 MB of heap. The largest measured process peak (494 MB, with the replay) is 48% of 1 GiB: a margin of a factor of 2.07. The container holds no replay, so its margin is larger. In the container, the pipeline measured at most 206 MB RSS after a scan of 10 public sites, and 109 MB to 113 MB for the fixture scans ("Measurements" in [the scan pipeline](../architecture/scan-pipeline.md)). With the 324 MB growth of the largest page, the container would stay near 440 MB: a margin of a factor of 2.3 (inferred).

The scan, tool and audit runners use `NODE_OPTIONS=--max-old-space-size=256`. The host sets this value in `apps/api/src/scans/runnerStart.ts` when it starts a container. V8 collects garbage before the process approaches the instance limit.

A scan that needs more heap than the limit ends the process with a V8 heap abort. A container that passes the memory of the instance gets a kill of the platform. A dead process does not end the stream of the runner, so the runner host also waits for the exit of the container (`monitor()`) during the scan. When the container exits first, the host reads the text of the exit and gives `RunnerOutOfMemory` for a memory exit (`apps/api/src/scans/runnerExit.ts`), also before the first progress event of the runner. The texts differ per platform:

| End | Local Docker | Cloudflare (measured on a test stage, 2026-12-04) |
| --- | --- | --- |
| V8 heap abort | exit 134 | "Container exited with unexpected exit code: 139" (SIGSEGV after "Reached heap limit") |
| Kill at the instance memory | exit 137 | "Process ran out of memory, configure higher memory limits or check the process telemetry for issues" (no exit code) |

The workflow tries again like after a crash. After 3 attempts the scan fails with one message: "The page needs more memory than a scan may use, so it cannot be scanned." See shadow-period.md for the measured time to that failure.

- `apps/api/test/runner-exit.test.ts`: the memory exits of both platforms give `RunnerOutOfMemory`, another exit a crash, and a broken stream without an exit and without progress "not ready".
- `apps/api/test/pipeline.test.ts`: a scan that runs out of memory on each attempt fails with the memory message.
- `test/stack/scan.test.ts` ("the runner container starts with its heap limit"): the security checker of `heap.fixture.test` fails with a defect that names the heap limit of the runner process. The stack lane reads 304 MB (256 MB of old space and the young generation). Without the flag the same image reports 4 144 MB on the test machine.

The stack lane does not run a real heap abort. On an arm64 host, the runner image (`linux/amd64`) runs under emulation, and there the V8 abort prints its error but the process does not exit within 120 s. On a native host the same abort ends the process in about 2 s (measured in the arm64 variant of the image).

## Mutation sample

`fallow mutation` ran on `packages/scanner/src` on 2026-12-02 as a sample:

- One mutant per line (`--mutants-per-line 1`): 11 444 of 28 227 mutants planned. 348 mutants in functions that write to a real system were left out.
- 2 runner processes, a time budget of 60 minutes after a dry run of about 30 minutes, load average 30 to 47. The run took the mutants in rank order, so the sample is not uniform over the files.
- The run started inside `packages/scanner` with an empty Fallow config (`--config <empty file>`), because the root Vitest config defines its projects in separate files, which the mutation runner cannot instrument.

| Measure | Value |
| --- | --- |
| Mutants that ran | 1 770 |
| Killed (with 21 timeouts) | 1 422 |
| Survived | 344 |
| Runtime error or flaky | 6 |
| Mutation score | 80.5% |
| Line coverage of the mutated files | 97.1% |
| Tests that failed on the original code | 0 |

Score per file, for files with 15 or more mutants that ran:

| File | Mutants | Survived | Score |
| --- | --- | --- | --- |
| `checkpoint-catalog/loader.ts` | 162 | 20 | 88% |
| `checkpoint-catalog/data.ts` | 95 | 0 | 100% |
| `checkers/agent-protocols/web-mcp.ts` | 77 | 14 | 82% |
| `checkers/agent-protocols/live-verification.ts` | 75 | 15 | 80% |
| `checkpoint-catalog.ts` | 75 | 8 | 89% |
| `sitemap-xml.ts` | 74 | 12 | 84% |
| `checkers/training-exposure.ts` | 70 | 17 | 76% |
| `checkers/agent-protocols/api-hygiene.ts` | 61 | 12 | 80% |
| `checkers/security/auth.ts` | 55 | 15 | 73% |
| `checkers/agent-protocols/commerce.ts` | 51 | 5 | 90% |
| `checkers/agent-protocols/skills.ts` | 48 | 10 | 79% |
| `checkers/security/headers.ts` | 46 | 16 | 65% |
| `checkers/security/tools.ts` | 44 | 9 | 80% |
| `checkers/agent-protocols/module.ts` | 43 | 28 | 35% |
| `checkers/agent-protocols/ai-catalog.ts` | 37 | 6 | 84% |
| `checkers/agent-protocols/nlweb.ts` | 37 | 7 | 81% |
| `messages.ts` | 36 | 10 | 72% |
| `checkers/agent-protocols/open-api.ts` | 35 | 11 | 69% |
| `checkers/agent-protocols/support.ts` | 34 | 10 | 71% |
| `checkpoint-catalog/aggregate.ts` | 32 | 6 | 81% |
| `checkers/security/cors.ts` | 31 | 2 | 94% |
| `methodology.ts` | 28 | 0 | 100% |
| `checkers/discovery/soft-404.ts` | 27 | 7 | 74% |
| `uri.ts` | 25 | 7 | 72% |
| `checkers/discovery/sitemap-llms.ts` | 25 | 7 | 72% |
| `taxonomy.ts` | 24 | 0 | 100% |
| `checkpoint-catalog/methodology-document.ts` | 22 | 13 | 41% |
| `scanner.ts` | 21 | 7 | 67% |
| `checkers/discovery/content.ts` | 20 | 6 | 70% |
| `checkpoint-catalog/result.ts` | 20 | 5 | 75% |
| `checkers/discovery/page-signals.ts` | 19 | 7 | 63% |
| `webmcp-registrations.ts` | 19 | 2 | 89% |
| `checkers/semantics/interaction.ts` | 18 | 1 | 94% |
| `checkpoint-catalog/definition.ts` | 17 | 1 | 94% |
| `html/selector.ts` | 16 | 3 | 81% |
| `checkers/discovery/dns-aid.ts` | 16 | 3 | 81% |
| `checkers/agent-protocols/a2a.ts` | 16 | 6 | 62% |
| `checkers/agent-protocols/docs-answer.ts` | 15 | 7 | 53% |

### Survivors that change a status, a score or a reason code

38 survivors are on a line that sets a status, a score or a reason code. Commit `test(scanner): assert the status, score and reason code that mutants changed` adds a test for 8 of them, and each new test fails with its mutant applied: the reason codes of 1.4 (two), 1.5 and 1.7, the status of 4.21 without response metadata, `not_found` for a 404 of the Common Crawl index, the score in `result/2` of the catalog, and `econnrefused` as a fatal page error. The score of the sample with these tests is 81.0%.

The other 7 survivors of this kind are closed. Commit `test(scanner): close the open status and reason code mutants` adds 5 tests that kill 6 of them, and each test fails with its mutant applied:

- 4.19 fails without a request when the fetcher cannot fetch a same-origin page.
- The stub of a module that is not ported gives a skip with the skip reason `not_ported` (the status and the skip reason: 2 mutants).
- 4.1 keeps a pass of the page when an external script registers an invalid tool.
- The soft-404 check refuses a redirect to a bot challenge page.
- 4.23 takes the response status from the bindings when the evidence status is `false`.

`packages/scanner/mutation-verdicts.json` holds the verdict of the last one: `max_score > 0` against `max_score != 0` in `result/2` of the catalog is equivalent, because a checkpoint never has a negative maximum score. Pass the file to a later run with `--verdicts packages/scanner/mutation-verdicts.json`. With the 14 new tests and the verdict, the score of the sample is 81.4%.

The other 23 of the 38 change a text on such a line (details, a recommendation, a progress message) or the methodology document, not the status, the score or the reason code. The 306 survivors on other lines change texts, the methodology document or internal values; the sample did not sort them further.

### Cutover gate

The coordinator accepted this gate on 2026-12-02:

- Gate: a mutation score of at least 80% on a sample of one mutant per line of `packages/scanner/src`, with 2 runners.
- Each survivor that changes a status, a score or a reason code has a test, or a note in `packages/scanner/mutation-verdicts.json` that names it as equivalent.
- The gate runs as a report before the cutover, not in CI: one sample takes about 90 minutes on this machine.
