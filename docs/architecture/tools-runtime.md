# Where a free tool request runs

Status: in production. First version: 2026-12-02. "Phoenix", "Elixir" and "Oban" name the former application and its parts. Its files (for example `lib/isagentready/...` and `*.exs`) are not in this repository.

This document describes where a request of a free tool runs on Cloudflare, its limits and its measurements. The domain logic is in `packages/tools` ([product domains](product-domains.md), section "Free tools"). The pages are in `apps/web` ([web routes](web-routes.md), section "Free tools").

Labels: "measured" is a number from a run that this document describes. "Inferred" follows from measured numbers or from the code. "Guess" has no measurement.

## Parts

| Part | Where | Replaces |
| --- | --- | --- |
| Tool pages and their POST handlers | `apps/web/src/routes/$locale/tools/`, `apps/web/src/pages/tools/` | `ToolsLive`, `RobotsTesterLive`, `LlmsTxtGeneratorLive`, `StructuredDataValidatorLive` |
| Server side of a posted form | `apps/web/src/server/tools.ts`, `tool-post.ts` | the LiveView event handlers |
| Internal tool endpoints | `apps/api/src/http/groups/ToolApi.ts`, `handlers/toolHandlers.ts` | (none: the LiveViews called the domain functions) |
| Tool runs and the quota | `apps/api/src/tools/` | `start_async` in the LiveViews, `RateLimit.check_tools/2`, `check_tool_pastes/2` |
| Tool runner host: one Durable Object per run, the hard stop | `apps/api/src/ToolRunnerHost.ts` | the task timeout of `start_async` |
| Tool runner container | `apps/scan-runner/src/ToolRunner.ts`, `toolRuntime.ts`, `tools/toolRunner.ts` | the BEAM process of the LiveView |
| Wire format | `packages/tools/src/Wire.ts` | (none) |

## Flow of one request

```text
browser ── POST /:locale/tools/<tool> ──> web Worker
   (or the runTool server function       1. body up to 1 MiB (pipeline), origin check
    when JavaScript runs)                 2. session cookie iar_session
                                          3. POST /internal/tools/... (service binding,
                                             cf-connecting-ip, x-tool-session-token)
                                                      │
                                          API Worker  ▼
                                          paste:  4. checked paste entry point in the Worker,
                                                     quota on the counters
                                          fetch:  4. target check (no quota for invalid input)
                                                  5. burst limit: 20 fetches a minute per address
                                                  6. lease of the address: one fetch at a time
                                                  7. one unit on the counters
                                                  8. ToolRunnerHost(<random id>).runTool
                                                     ──> ToolRunner container: checked entry
                                                         point on the pinned transport
                                          9. reply: 200 with the result, or the status of
                                             the failure (422, 429, 500, 502, 503, 504)
   <── HTML with the result ─────────────
```

## Decisions

| Question | Decision | Reason |
| --- | --- | --- |
| Where does a fetch run? | In a container | The pinned transport (`lib/outbound-transport`) needs Node sockets to pin each address. A Worker cannot pin the address of a `fetch`. |
| Where does a paste run? | In the API Worker | A paste makes no outbound request. The evaluation checks one deadline before each bounded step (`runSteps` in `packages/tools`), so a Worker can run it. |
| Shared instances with the scans? | No: a container class of its own (`ToolRunner`), at most 3 instances | With shared instances, 4 slow scans would block each tool run, and a burst of tool runs would block scans. The stack lane proves the separation: a tool run completes while 4 slow scans hold every scan instance. |
| Runs per address | One fetch at a time. A run holds a lease of its client address (`ToolRunLease`, one Durable Object per address, `apps/api/src/tools/lease.ts`). A second fetch of the same address gets "busy" and spends no unit. The lease ends when the container of the run is gone, or at its time limit when a crash leaves it or the container does not stop: 70 s after the start, or 40 s after the answer. A next run of the address waits at most about 6 s for a container that ends, and then gets "busy". | The 3 instances serve all visitors. Without the lease, one address could hold each instance with slow runs against a site it controls (the review measured 22 s for each run against a slow site), and every other visitor would see "busy". |
| Runs per instance | One. The host object has a random name per run. | A destroy at the deadline stops the whole instance. With one run per instance, the hard stop of one run never stops another run, and a hostile site cannot leave state for the next run. The program also answers `Busy` to a second request. |
| Instance type | `basic` (1/4 vCPU, 1 GiB), as the scan runner | A tool parses pages of up to 2 MB with the parsers of the scanner. The scan runner measured 82 MB of RSS with stub checkers; the peak of a 2 MB page is not measured. `lite` (256 MiB) can be enough (guess). Measure before a change. |
| Quota in the container | The API Worker spends the unit on the Durable Object counters before the call. The container runs the entry point with `prepaidToolQuota`, which allows that one unit and refuses each later one. | The container has no binding to the counters. The entry points of `packages/tools` keep their order (input check, quota, fetch), so no code path skips the quota. |
| Quota store | The same `ScanQuotaCounter` objects and the same `consume` function as the scan quota | The rule is the same: a fixed window of one hour per bucket, one call at a time per bucket. Only the bucket keys differ. |
| What does the visitor see while a container starts? | The host tries to start a container for at most 20 s. Then the page shows "The free tools are busy. Please try again in a minute." (`503`, `Retry-After: 60`) and the unit comes back. | A scan can wait in a workflow for minutes. A tool answers a form post, so the visitor waits in the request. Phase 0 measured up to 3.5 minutes of provisioning after a deploy; a request cannot wait that long. With JavaScript, the submit button shows its loading state during the wait. |
| Hard deadline | 40 s from the call to the container, enforced by the host (destroy). With the start wait, one request ends after at most 60 s. When the last run of the address still ends, the request first waits for its lease, at most about 6 s more (inferred). | The longest tool budget is 25 s for the fetch plus 5 s for the evaluation. The 10 s margin covers the RPC. |
| When does the container end? | The host answers when the tool has its outcome. The runner then sends its function counts and its CPU profile to Fallow Cloud. The host waits for that send for at most 5 s, destroys the container, and then frees the lease of the address. A run without an outcome destroys the container at once. | No visitor waits for the send. The container holds one of the 3 instances until the destroy. |
| Endpoints | `POST /internal/tools/...`, group `tools`, excluded from the OpenAPI document | The Phoenix router has no tool API. The browser pipeline of the web Worker does not forward `/internal/`. |

## Limits

No path starts work or sends an outbound request without these limits:

| Limit | Value | Where |
| --- | --- | --- |
| Request body that reaches the router | 1 MiB, also without a declared length, whatever the path | `boundedRequest` in `apps/web/src/shell/pipeline.ts`. TanStack Start parses the whole body of a server function call before its validator runs. |
| Form body | 1 MiB, URL-encoded only | `readToolForm` in `apps/web/src/server/tools.ts` |
| Server function data | 16 form fields, 1 Mi code units; each llms.txt field cut before a pass over it | `apps/web/src/pages/tools/tool-call.ts` |
| Cross-origin post | refused (no tool run) | `sameOrigin` |
| String field on the wire | 1 MiB | `Wire.ts` |
| Burst per address | 20 fetches a minute, after the target check. A paste and invalid input do not count, as Phoenix had no burst limit for the tools. | Rate Limiting binding of the API Worker |
| Fetch runs per address at the same time | 1 | `ToolRunLease` |
| Fetch quota | 30 per session and 120 per address, each hour | `toolLimits` in `packages/tools`; counters in `ScanQuotaCounter` |
| Paste quota | 120 per session and 600 per address, each hour | the same |
| Requests of one run | 1 (robots.txt, structured data) or 12 (llms.txt draft) | `withToolBudget` in `packages/tools` |
| Body of one response | 2 MB | `withToolBudget` |
| Redirects of one request | 5 | the pinned transport |
| Run deadline in the tool | 25 s fetch and 5 s evaluation, or 20 s for a draft | `packages/tools` |
| Hard stop | 40 s, then the host destroys the container | `ToolRunnerHost` |
| Start wait | 20 s | `ToolRunnerHost` (`TOOL_READY_WAIT_MS`) |
| Concurrent runs | 3 | `TOOL_RUNNER_MAX_INSTANCES` |
| llms.txt live update | no quota; the body is at most 1 MiB, and the server function cuts each field to its limit (56 200 characters in total) | `renderLlmsText` |

The live update of the llms.txt text spends no quota, as the `update` event of the LiveView did. Its work is one pass over the bounded fields.

## Differences to the Elixir application

| Area | Elixir | Cloudflare | Effect |
| --- | --- | --- | --- |
| Concurrent tool runs | No limit beyond the quota (`start_async`) | At most 3; a fourth waits up to 20 s, then gets "busy" | A burst of runs from many addresses waits or gets "busy" |
| Busy or starting runner, or a second fetch of one address | (none) | "The free tools are busy. Please try again in a minute." No unit is spent. | New message in the `web` domain of `packages/i18n` |
| Burst of fetches | (none) | 20 fetches a minute per address, then the rate limit text with 1 minute | Below the hourly quota of a session (30), so a visitor with a session does not meet it |
| A crash of the runner after the start | `{:exit, _}`: "The robots.txt request failed. Please try again." or "The request failed. Please try again." | The same text (failure `RunFailed`, status 500) | None |
| Retry time of the quota | Seconds rounded down (`div/2`) | Seconds rounded up, at least 1 (the shared `consume`) | The minutes of the message can differ by one at an exact minute boundary |
| Hammer counts a refused hit | yes | no | No visible effect: the decision of each later call is the same |
| Session | The signed Phoenix session (`scan_session_id`) | Cookie `iar_session` (a UUID), set on the first post | The cookie is not signed. A visitor can choose any session id, but the address bucket counts each request, as in Phoenix, where a visitor could drop the session cookie. |

## Measurements

The stack lane on 2026-12-02 (local `workerd` and Docker on a laptop, machine load 21 to 28): the 5 API tests of `test/stack/tools.test.ts` ran in 69 s, including the deploy of both containers. The test "a tool run does not wait while every scan instance is busy" requires the tool run to finish in less than 8 s while 4 slow scans hold every scan instance; it passed (measured, one run).

The local dev stack on 2026-12-02 at 19:18 (`alchemy dev` in local `workerd` and Docker, fixture mode, machine load 28 to 31 from other work), 10 sequential calls of `POST /internal/tools/robots-txt-tester/...` from the test machine, each from another address:

| Call | Runs | Median | Min | Max | Status |
| --- | --- | --- | --- | --- | --- |
| Fetch mode: host object, new container, start, run, destroy | 10 | 1.70 s | 1.22 s | 13.97 s | 200 for each |
| Paste mode: in the Worker | 10 | 13 ms | 11 ms | 81 ms | 200 for each |

Each fetch run starts a new container instance, so the start of the container is most of the time of a fetch (inferred: the paste needs 13 ms, and the fixture site answers in memory). The maximum of 14 s was one run; its cause is not measured (guess: a container start while Docker on the loaded machine was slow). Local Docker is not the Cloudflare platform: measure on a stage before the cutover.

The client bundle of the robots.txt tester page is 9.9 kB and contains no Effect code (measured, one production client build: no `TaggedError`, `FiberImpl` or tool internals in any client asset).

Not measured yet: the start time of a tool runner instance and the call time on Cloudflare, and the peak memory of a run with a 2 MB page. The host logs `startMs`, `callMs` and the runner reports `run_ms`, `rss_bytes` and `heap_used_bytes` for each run, as the scan runner does. Measure them on a temporary stage, as [the scan pipeline](scan-pipeline.md) did, before the cutover.
