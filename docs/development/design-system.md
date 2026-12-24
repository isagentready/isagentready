# The React design system

Status: part of phase 1 of the migration plan. Date: 2026-12-02.

The package `packages/ui` is the React port of the Phoenix components in `lib/isagentready_web/components/`. The web app uses it when it ports the pages. The Phoenix components stay in place until the cutover.

## Rules of the port

- A React component renders the same markup, the same classes and the same ARIA attributes as its Phoenix component. Only the LiveView attributes (`phx-*`, `data-phx-*`) are absent.
- The styles are a copy of `assets/css/app.css`: Tailwind CSS 4, DaisyUI 5 and the same `light` and `dark` themes. `packages/ui/src/styles/app.css` leaves out the LiveView variants and the LiveView wrapper rule. The icon plugin `src/styles/phosphor-icons.ts` is a port of `assets/vendor/phosphoricons.js`.
- Each visitor loads the stylesheet before the first paint, so keep it small. An icon class (`ph-<name>`) names only its SVG, and one shared rule in `app.css` paints each icon. The `exclude` list of the daisyUI plugin holds the components that the site does not use. Remove a component from that list before you use its classes.
- A component takes translated text as props. A component that calls Gettext in Phoenix calls the same message of `@isagentready/i18n` (see [the list](#components-with-their-own-messages)).
- `packages/ui` does not import Effect.
- A link renders through `LinkProvider` from `@isagentready/ui/link`. Without a provider, a link is a plain `<a>`. The web app gives the router link.
- A LiveView hook is a DOM behaviour in `src/hooks`: a function that starts on an element and returns the function that stops it. The component starts it in an effect: `useEffect(() => mountOn(ref, behaviour), [dependencies])`. The effect is `mounted`, a change of the dependencies is `updated`, and the cleanup is `destroyed`.
- A chart component renders its container with the config in `data-config`, as Phoenix does. The D3 renderer is a separate chunk that loads after the mount. A radar chart in a closed `<details>` loads when the details opens.
- The ids that Phoenix generates (`System.unique_integer`) come from `useId` in React. Where a Phoenix component sets a fixed id after `{@rest}`, the fixed id also wins in React.

## Package layout

| Folder | Content |
| --- | --- |
| `src/core` | `CoreComponents`: icon, button, flash, header, list, table, input |
| `src/atoms` | `DesignSystem.Atoms` |
| `src/cards` | `DesignSystem.Cards` |
| `src/forms` | `DesignSystem.Forms` |
| `src/features` | `DesignSystem.Features` and the outcome components |
| `src/layout` | `Layouts`: navigation, footer, flash group, toggles, brand logo |
| `src/monitoring` | The monitoring components of the LiveViews |
| `src/charts` | `Charts` and the D3 renderers in `src/charts/draw` |
| `src/hooks` | The DOM behaviours and their controllers |
| `src/lib` | Helpers, the link provider, the code highlighter |
| `stories` | One Storybook file for each Phoenix story, with the same groups and variations |
| `test` | The parity tests and their fixtures |

Import a component by its path, for example `@isagentready/ui/atoms/badge`. The charts are at `@isagentready/ui/charts` and the styles at `@isagentready/ui/styles.css`.

## Commands

```bash
pnpm --filter @isagentready/ui storybook            # Storybook on localhost:6006
pnpm --filter @isagentready/ui build-storybook      # Static Storybook in storybook-static
pnpm --filter @isagentready/ui capture-phoenix      # Phoenix story HTML to test/fixtures/phoenix
pnpm --filter @isagentready/ui compare-screenshots  # Screenshot comparison, see below
pnpm --filter @isagentready/ui bundle-size          # Bundle of a page with the atoms and a chart
```

The capture and the comparison need the Phoenix Storybook. Start the Phoenix application with Docker. In a worktree, set `POSTGRES_PORT=0`:

```bash
docker compose run --rm -p 4417:4000 web    # Phoenix Storybook on localhost:4417/storybook
```

## Storybook

The package uses Storybook 11.0.0 with `@storybook/react-vite`. Storybook builds on the Vite of Vite+, through the pnpm override of `vite`. The build works without extra configuration.

`.storybook/main.ts` turns off the docgen of the components (`typescript.reactDocgen: false`). The docgen needs the TypeScript compiler API, and TypeScript 7 of the workspace has no compiler API. The stories show no generated props table.

`.storybook/preview.tsx` renders each story in a `psb-sandbox` element, the same as Phoenix Storybook. A toolbar switch sets the theme on `<html>`.

## Proof of equal rendering

### HTML

Two tests compare the HTML of React with the HTML of Phoenix after normalization:

- `test/parity.test.tsx` renders each story group and compares it with the Phoenix story in `test/fixtures/phoenix`. `capture-phoenix` writes these fixtures from the visual test pages of Phoenix Storybook.
- `test/components.test.tsx` covers the components without a Phoenix story. `scripts/render-phoenix.exs` renders each case in the Elixir application and writes `test/fixtures/phoenix-components.json`. Run it again after a change to a Phoenix component:

  ```bash
  docker compose run --rm web mix run --no-start packages/ui/scripts/render-phoenix.exs
  ```

The normalization (`test/html.ts`) does these steps on both sides:

- It removes comments, the `phx-*` and `data-phx-*` attributes, and empty `class` attributes.
- It sorts the attributes, collapses white space and joins adjacent text nodes.
- It normalizes the order of the declarations in a `style` attribute.
- It replaces generated ids (for example `score-123` and `score-_r_1_`) with a placeholder, and the Makeup `data-group-id` values with their order.
- It sorts the keys of the JSON in `data-config`. Jason orders the keys of an Elixir map in another way than React.

`test/known-differences.ts` lists the differences that the port accepts. Each entry has the reason:

| Scope | Difference |
| --- | --- |
| All stories | Phoenix renders `src=""` on a hidden favicon image. React renders no empty `src`. |
| All stories | Phoenix renders `style=""` for a false conditional style. React renders no empty `style`. |
| `atoms/code_block`, group 0 | Makeup splits a single-quoted HTML attribute at each space and lexes HEEx expressions as Elixir. The React highlighter keeps a single-quoted value as one string. The test checks that this group still differs, so a fix removes the entry. |

The stories in `stories/next` belong to components without a Phoenix source: the result view of report contract 4.0 (`JourneyStrip`, `ScoreComposition`, `CategoryTiles`, `GradeScale`, `NextFixCard`, `TopFixList`, `ShareMenu`, `ProfileFilter`, `SegmentedFilter`, `RobotsGroupCard`, `FixStepList`, `BotProtectionNote`). The parity test leaves them out; `test/result-v4.test.tsx` tests them.

No component has default color limits: the caller names the limits of the methodology version of its scan. `ScoreGauge` and `SegmentedGauge` take a `scale` with the grade and color thresholds. `ResultSummaryCard`, `CategorySection` and a `LetterGrade` with only a score take `bands`. Each `RadarChart` datum names its `band`: `withBands(data, bands)` adds it. `scoreBandsOf(currentColourBands)` gives the `bands` of the current version. Browser code imports `currentColourBands` from `@isagentready/scanner/score-colours`. The `current-version` module brings the schema modules of Effect into the bundle, and `apps/web/scripts/build-check.ts` refuses that. `legacyScale` and `legacyScoreBands` hold the thresholds of the Elixir versions (green from 70, A+ from 95). A chart of a report of methodology 2027-01 takes `scaleFromGradeBands(report.grade_bands, ["A", "B"], ["C"])`, so 70 to 74 is orange and no grade is A+. The 4.0 result view draws no D3 chart; the OG image and the compare page can use the scale.

The Phoenix story `charts/radar_chart` has no `aria_label`, which the component requires, so Phoenix cannot render it. The React story adds the label. The parity test renders the React groups without a reference.

### Screenshots

`scripts/compare-screenshots.ts` takes a screenshot of each variation sandbox in Phoenix Storybook and in the static React Storybook. It compares the two with pixelmatch (threshold 0.1) in the `light` and `dark` themes and at 1440 × 1000 and 390 × 844 pixels.

```bash
pnpm --filter @isagentready/ui build-storybook
pnpm --filter @isagentready/ui compare-screenshots http://127.0.0.1:4417 storybook-static screenshot-report [story-prefix]
```

The script makes both sides equal before it takes a screenshot:

- It stops the animations and the transitions.
- It sets `data-theme` on `<html>` and on each sandbox. Phoenix Storybook sets the theme on each sandbox.
- It sets the font smoothing of the application (`auto`) on both sides. The wrapper of Phoenix Storybook turns on `antialiased`, which the application does not.
- It waits for the fonts, and for the D3 transitions when the page has a chart.

The script writes `report.json`. For each comparison with a difference, it writes the diff image and both screenshots.

Each Phoenix sandbox gets a new page load, shows alone and scrolls to the top of the viewport. A sandbox lower on the page starts at a fractional position, which moves its pixels. A fixed flash toast then has the same place on both sides. A screenshot of a sandbox that is taller than the viewport changes how Chrome paints the text of the next sandbox on the same page, so the script loads the page again for each sandbox.

Result on 2026-12-02 (measured, one run, before the fixes below): 856 comparisons of 52 stories. 795 are identical. 20 have more than 0.5% different pixels:

| Story | Difference | Cause |
| --- | --- | --- |
| `monitoring/first_check_pending`, `monitoring/existing_run` (16 comparisons) | 3% to 11% | Two causes in Phoenix Storybook, not in the components. Phoenix Storybook loads the Font Awesome stylesheet, whose unlayered `.sr-only` rule wins over the layered `sm:not-sr-only` utility, so the step list of the setup progress is hidden. Phoenix Storybook does not register the `LocalTime` hook, so the time keeps its UTC fallback. React shows the step list and the local time, as the application does. |
| `atoms/code_block` group 1 (4 comparisons) | 0.5% to 2% | The capture order. The script took the screenshot of group 0, which is taller than the viewport, on the same page first. After that screenshot, Chrome painted the monospace text of group 1 a little differently. Each side gives 0 different pixels against itself, and the Phoenix HTML in the React page gives 0 against React. With a new page for each sandbox, the group has no comparison above 0.5% (measured for `atoms/code_block` only). |

`charts/radar_chart` has no comparison, because Phoenix cannot render its story.

### Causes of the differences below 0.5%

| Story | Before the fix | Cause |
| --- | --- | --- |
| `page/footer` | 0 of 12 identical, at most 0.02% | React renders each JSX part of a text as its own text node: `"©" + " " + "2026 IsAgentReady…"` and `"By" + " "`. Chrome shapes each text node on its own, so some glyphs paint a little differently from the one text node of Phoenix. `normalize()` on the React page gives 0 different pixels. |
| `monitoring/ownership_recovery` | 4 of 8 identical, at most 0.005% | The same text node split: `"Domein" + ": " + "example.com"` and `"Naam of host" + ": " + "_agentready.example.com"`. |
| `atoms/expandable`, `cards/alert_card`, `features/stage_strip` | Some groups at most 0.3% | Probably the same text node split: the test finds it in these stories (in two story texts and in the `passed/total` counts of the stage strip). Not measured with `normalize()`. |
| `cards/stat_card`, `atoms/tabs` | Some groups at most 0.5% | Not explained. The text node test finds no split in these stories. |

The components and the stories now join the parts of each text in one string. `test/text-nodes.test.tsx` renders each story in happy-dom and fails on two adjacent text nodes. The full comparison after these fixes did not run yet.

## Components with their own messages

These modules call a message of `@isagentready/i18n`, because the Phoenix component calls Gettext. The other components take all text as props.

| Module | Messages |
| --- | --- |
| `atoms/arrow-link`, `cards/card` | The default link label "Navigate" |
| `atoms/callout` | The titles NOTE, TIP, IMPORTANT, WARNING |
| `atoms/code-block`, `atoms/copy-button` | The copy button labels |
| `atoms/pagination` | "Pagination", "Previous page", "Next page" |
| `atoms/skeleton` | "Loading" |
| `atoms/vs-badge` | "VS" |
| `core/flash`, `core/table` | "close", "Actions" |
| `features/blog-card` | The reading time |
| `features/category-score-chip`, `features/category-section` | The weight, "Highlights", "Loading" |
| `features/checkpoint-chips`, `features/checkpoint-row` | The stage, strength, evidence and status names, the score |
| `features/command-block`, `features/share-buttons` | The copy and share labels and the copy feedback |
| `features/platform-install` | The headings and labels of the install cards |
| `features/recommendation-card`, `features/references` | The priority names, "Sources", "Reference" |
| `features/result-summary-card`, `features/stage-strip` | The status counts, the coverage texts, "Results per stage" |
| `features/scan-form` | "Website URL" |
| `features/training-exposure-panel` | The panel heading and the status names |
| `layout/*` | The navigation, the footer, the toggles and the flash group |
| `lib/helpers` | The short category names |
| `monitoring/copy` | The monitoring texts that Phoenix translates with Gettext |

The monitoring copy also holds texts that Phoenix does not translate with Gettext. See [Translations](i18n.md#copy-outside-gettext).

## Bundle size

`pnpm --filter @isagentready/ui bundle-size` builds `test/fixtures/bundle/atoms-and-gauge.tsx` with minification. The page renders twelve atoms and the score gauge. Measured on 2026-12-02:

| Chunk | Raw | gzip |
| --- | --- | --- |
| Entry (React, React DOM, the atoms, the gauge container, the messages) | 242.2 KiB | 75.2 KiB |
| Score gauge renderer (D3), loaded after the mount | 62.9 KiB | 20.0 KiB |

React and React DOM alone give 213.7 KiB raw and 65.8 KiB gzip with the same build. The atoms, the gauge container and their messages add 9.4 KiB gzip. The messages of both locales are in the bundle. Only the used messages are in it.
