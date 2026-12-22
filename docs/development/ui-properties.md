# UI properties with Bombadil

[Bombadil](https://github.com/antithesishq/bombadil) tests the website with properties. It clicks, types, scrolls and navigates at random. In each state, it checks each property of the specification. A property is a rule that is true on each page, for example "no page is wider than the viewport".

```bash
pnpm test:ui-properties                            # 2 minutes for each viewport
BOMBADIL_TIME_LIMIT=10m pnpm test:ui-properties    # A longer exploration
```

The lane needs Docker, as `pnpm test:stack` does. The npm package `@antithesishq/bombadil` holds the binary for macOS (Apple silicon) and Linux (x64 and arm64). Bombadil starts a Chromium of the pinned Playwright: the headless shell by default, the full Chromium with `BOMBADIL_CHROME_VARIANT=full`. Install the one that you use with `pnpm exec playwright install chromium-headless-shell` or `pnpm exec playwright install chromium`.

## What the lane does

`test/stack/ui-properties/bombadil.test.ts` runs these steps:

1. It starts the stack in local workerd and Docker, from a production build of the website. The rankings come from the seed of `test/stack/support/rankingsSeed.ts`.
2. It scans the fixture sites of `SCANNED_DOMAINS` (`spec/routes.ts`), so the report and compare pages have data. It starts the fake monitoring provider of the stack lane, so the monitoring flows get answers. It starts no fake Stripe: the checkout URL of the fake is the real hosted checkout, so a checkout would leave the site. The checkout form then shows its failure notice.
3. It runs `bombadil browser test` with `--exit-on-violation` one time for each viewport: a phone (375 by 812) and a desktop (1280 by 800). The traces go to `.bombadil/phone.bin` and `.bombadil/desktop.bin`.
4. When a property fails, it runs `bombadil browser shrink` for the first violated property against the same stack. The shrunk trace goes to `.bombadil/<viewport>-shrunk.bin`. It has a shorter list of steps with the same violation.

The stack lane (`pnpm test:stack`) does not run this folder.

## The specification

`test/stack/ui-properties/spec/specification.ts` exports the properties and one action generator. Bombadil runs the module in its own runtime and runs each extractor in the page. Thus the module imports only `@antithesishq/bombadil`, `./site.ts` and `./routes.ts`, and the Effect lint rules do not apply to it.

A click can open a page of another origin, for example when the layout moves and an external link gets the click. Bombadil then only goes back. The properties do not check that page (`elsewhere`), and the error properties ignore an error when all its scripts have another origin (`spec/site.ts`). An error without a known script origin counts for the website. An error page of the browser for a URL of the website is still checked.

The properties:

| Property                                                                     | Rule                                                                                                                          |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `startsOnSite` | The first page has an `http` or `https` origin. The other properties take it as the origin of the website. |
| `noUncaughtExceptions`, `noUnhandledPromiseRejections`, `noConsoleErrors` | The rules of the defaults of Bombadil, for the errors of the website only. A React hydration error is an uncaught exception. |
| `noUnexpectedHttpStatus` | No page answers with a status of 400 or more. Allowed: a `422` with a field error, a `429` on a scan, compare, tool or site audit page or on `/api`, and the `404` of `/<locale>/scan`. |
| `noHorizontalOverflow`                                                       | No page is wider than the viewport. The `culprit` value names the element that sticks out.                                    |
| `themeFollowsChoice` | Each page of a locale has a theme choice. The theme is the chosen theme, or the color scheme of the browser for the system choice. |
| `themeChoiceIsStable` | Only a theme control changes the theme choice: a click on a control with "theme" or "thema" in its name, or a key press. A navigation, a reload or another click keeps it. The theme control sets the choice in a view transition and marks it in `data-theme-pending` until then. When that choice is still pending after the control, only that choice can show one action later. |
| `documentHasTitleAndLanguage`                                                | Each page has a title, and its `lang` matches the locale of its path.                                                         |
| `noFormattingLeaks`                                                          | No text shows `NaN`, `Infinity` or `[object Object]`, and no text node is only `undefined` or `null`.                         |
| `noBrokenChartGeometry`                                                      | No SVG attribute holds `NaN` or `Infinity`.                                                                                   |
| `invalidFieldsHaveErrorText` | Each field with `aria-invalid="true"` points at a non-empty error text with `role="alert"`. A helper text does not count. |
| `noBrokenImages`                                                             | No broken image stays on the page for more than one second.                                                                   |
| `idsAreUnique`                                                               | No two elements share an id.                                                                                                  |
| `oneMainAndHeading`                                                          | Each page has one `<main>` and one `<h1>`.                                                                                    |

The action generator `exploration` adds these actions to the defaults of Bombadil:

- `submitUrl` fills a URL field (`data-url-input` or `type="url"`) with a value of `URL_FIELD_VALUES` and submits the form. The values are fixture sites and values that the URL validation refuses.
- `visit` opens a page of `DEEP_LINKS` directly.

The clicks skip the links to the reports of the seeded rankings rows (`isSeededRankingLink`). The seed writes these rows without a stored report, so their report pages answer 503. The seed and the filter use one list of domains, `spec/seededDomains.ts`. Add the domain of a new seeded website there. A scan in the fixture mode never leaves the scan runner container, so a value that Bombadil types reaches no real site.

The nav scan form sends an input without a host, for example an empty field, to `/<locale>/scan`. That page answers 404 on purpose (`scanPath` in `apps/web/src/shell/page-nav.ts`).

## The Chromium variant

Each variant failed in a different way, so the lane takes the variant as a setting:

- The full Chromium 159.0.8154.6 of Playwright 1.65 crashed with signal 5, on macOS and in CI. Playwright 1.66.0 brings Chromium 160, which does not have this fault. See "The crash of Chromium 159". The headless shell had no crash, so it is the default.
- On the Linux runner of CI, the headless shell stopped three times with "previous begin frame still pending". It renders frame by frame, and the runner has little CPU. CI uses the full Chromium.

A crash or a driver error stops Bombadil with exit code 1, not 2.

### The crash of Chromium 159

Bombadil then stops with "the page under test crashed (status crashed, error code 133)". The code can also be 5. Both codes mean signal 5 (133 is 128 plus 5). These steps crash the browser:

1. A click on a theme control starts a view transition. The theme script animates `::view-transition-new(root)` with `Element.animate`.
2. The page navigates to another document before that animation ends.
3. Back restores the page from the back/forward cache.
4. A click on a theme control starts a new view transition before the first animation ends.

The headless shell does not restore a page from this cache, so it did not crash. Chromium 159.0.8154.59 still has the fault, and 159.0.8154.112 does not. A page without the code of the website crashes in the same way, and the flags of Bombadil are not necessary. When the crash comes back after an update of Playwright, repeat these steps first.

### Network changes

On Linux, Docker adds a network interface to the host for each container, and removes it at the end. With IPv6, that interface gets an address of its own. When the addresses of the host change, Chromium stops each request that waits for a connection, also a request to `localhost`. It keeps the requests that already have a connection. The rankings page loads many favicons at the same time, so the next request waits.

A container that starts or stops during the exploration can thus cause two violations that are not faults of the website:

- `oneMainAndHeading`: a document request stops, and the browser shows its own error page with `ERR_NETWORK_CHANGED`. The trace has the URL `chrome-error://chromewebdata/`. That page has one `<h1>` and no `<main>`.
- `noConsoleErrors`: a server function request stops with "TypeError: Failed to fetch". When the request loads a page, the website shows its error page and logs the error. This is correct. A trace does not hold the network error code, so compare the time with `address-changes.log`.

CI turns off IPv6 for `docker0` and for each new interface, so the addresses stay the same. The artifact has the file `address-changes.log`. When it shows a change at the time of a violation, look at the network first. On your own Linux machine, run these commands before the lane:

```bash
sudo sysctl -w net.ipv6.conf.default.disable_ipv6=1
sudo sysctl -w net.ipv6.conf.docker0.disable_ipv6=1
```

The commands apply until the next restart. Docker on macOS runs in a virtual machine, so its containers add no interface to the host.

## Settings

| Variable                     | Default     | Meaning                                                      |
| ---------------------------- | ----------- | ------------------------------------------------------------ |
| `BOMBADIL_TIME_LIMIT`        | `2m`        | The time that Bombadil explores each viewport.               |
| `BOMBADIL_SHRINK_TIME_LIMIT` | `5m`        | The time that Bombadil shrinks a trace with a violation.     |
| `BOMBADIL_OUTPUT_DIR`        | `.bombadil` | The folder of the traces.                                    |
| `BOMBADIL_NO_SANDBOX`        | `false`     | `true` runs Chromium without its sandbox. CI needs it.       |
| `BOMBADIL_CHROME_VARIANT`    | `headless-shell` | `full` runs the full Chromium. CI uses it.              |

These variables configure a test lane, as `STACK_MAX_WORKERS` does, so `.env.schema` does not list them.

## A failed run

The test prints the trace paths. Open a trace in the browser:

```bash
pnpm exec bombadil browser inspect .bombadil/phone-shrunk.bin
```

`pnpm exec bombadil trace .bombadil/phone-shrunk.bin` lists each state with its action and its URL. A reproduce or a shrink run needs the stack of the run, so it works only while the lane runs.

## CI

The workflow `UI properties` (`.github/workflows/ui-properties.yml`) is not a part of the CI gate, because the start of the stack takes about 10 minutes.

- A pull request that changes the website runs 2 minutes of exploration for each viewport next to CI.
- Each night, 10 minutes of exploration for each viewport run on `main`.
- A manual run takes the time limit as an input, at most 20 minutes.

When a property fails, the job keeps `.bombadil/` as the artifact `bombadil-traces` for 14 days.
