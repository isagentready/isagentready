# TypeScript toolchain

Status: phase 0 of the migration plan. Date: 2026-12-02.

This document records the toolchain of the TypeScript workspace and the runs that prove it. Phase 0 ports no product code. One small stack proves each part of the target platform.

## Versions

All versions are exact. The catalog in `pnpm-workspace.yaml` pins the shared versions.

| Package | Version | Note |
| --- | --- | --- |
| `vite-plus` | 1.8.0 | Vite 8.3.8, Vitest 5.1.1, oxlint 1.94.0, oxfmt 0.79.0, tsrs 7.1.0-beta.tsrs4 |
| `effect`, `@effect/platform-*`, `@effect/vitest`, `@effect/sql-d1` | 4.2.0 | A pnpm override sets `@effect/sql-d1`, which Alchemy depends on |
| `@effect/tsgo` | 0.74.1 | Supports tsrs `7.1.0-beta.tsrs4` and oxlint 1.94.0 |
| `alchemy`, `@alchemy.run/*` | 2.0.0-beta.87 | |
| `fallow` | 3.52.0 | |
| `@tanstack/react-start` | 1.170.0 | |
| `react`, `react-dom` | 19.3.1 | |
| `storybook`, `@storybook/react-vite` | 11.0.0 | `packages/ui`. Builds on the Vite of Vite+ |
| `tailwindcss`, `@tailwindcss/vite` | 4.3.4 | `packages/ui` |
| `daisyui` | 5.0.35 | `packages/ui` |
| `@inlang/paraglide-js` | 3.2.2 | `packages/i18n` |
| `happy-dom` | 21.0.4 | The DOM of the `packages/ui` tests that need one |

A pnpm override maps the package `vite` to `@voidzero-dev/vite-plus-core@8.3.8001`, and `vitest` to 5.1.1. Alchemy, TanStack Start and Vitest then use the Vite and the Vitest of Vite+. The repository does not install `@cloudflare/vite-plugin` and has no `wrangler.jsonc`.

## Layout

```
alchemy.run.ts          The one stack. Imports the entry module of each app.
apps/api                Worker: the scan API, the scan workflow, the Durable Objects of the scan pipeline, the cron sweep
apps/scan-runner        Container: Cloudflare.Container with `main`, Node runtime. Runs one scan at a time.
apps/web                TanStack Start, deployed with Cloudflare.Website.Vite
packages/scanner        The scanner. Imports only effect and parse5.
packages/db             SQL migrations and queries on effect/sql
packages/i18n           The Gettext messages as typed message functions. See i18n.md.
packages/ui             The React design system and its Storybook. See design-system.md.
packages/scan-progress  The progress messages of a scan and the browser client (no Effect)
packages/mcp-app        The views of the MCP App, their bridge client and a fake host (no Effect)
lib/outbound-transport  The SSRF-safe outbound transport for Node (see outbound-transport.md)
tools/etl               The conversion from PostgreSQL to D1 and R2, a command-line tool
test/stack              The stack lane
tooling/                Lint plugin, fallow rule pack, dev script
```

The Elixir application also uses `lib/` and `test/`. Vite+, tsrs and fallow ignore the Elixir paths until the cutover.

## Gates

| Gate | Command | What it checks |
| --- | --- | --- |
| Static checks | `pnpm check` (`vp check --deny-warnings`) | oxfmt, oxlint with the Effect rules, tsrs type check |
| Unit tests | `pnpm test` (`vp test`) | The tests of each package |
| Code health | `pnpm fallow` (`fallow`) | Dead code, duplication, complexity, boundary rules and rule pack of the complete tree |
| Change gate | `pnpm exec fallow audit --base <base branch>` | The same analyses for the files that a pull request changes, plus styling and diff risk warnings |
| Stack lane | `pnpm test:stack` | The complete stack in local workerd and Docker |

### Type check

`tsrs` is the type gate. `vp check` runs it through the type-aware lint (`lint.options.typeAware` and `lint.options.typeCheck`). One root `tsconfig.json` covers the whole workspace.

`pnpm install` runs the `prepare` script. The script patches the oxlint binding and the tsrs binary of Vite+ with the Effect diagnostics (`effect-tsgo patch --no-typescript --oxlint --tsrs`). Maple uses the same script.

The lint config extends the `strict` and `effect-native` presets of `@effect/tsgo`. `vite.config.ts` turns off five Effect rules and gives the reason for each. Two rules are off everywhere:

- `unstable-api-usage`: Effect 4 marks HttpApi, Workflow, SQL and SecureRandom as unstable. The workspace uses them on purpose.
- `schema-class-missing-brand`: a brand on each error class adds no safety.

The plugin of the Effect language service in `tsconfig.json` turns off the same two diagnostics. Three rules are off only in some files:

- `process-env` in `alchemy.run.ts`, which reads the environment before the Effect runtime starts.
- `async-function` in `apps/web/src`, because TanStack Start server functions are Promise-based.
- `any-unknown-in-error-context` in test files, because the Alchemy test harness types the errors of its HTTP helpers as `unknown`.

The lint also enforces named exports (`import/no-default-export`) and return types on exported functions (`typescript/explicit-module-boundary-types`). The default export is allowed only in the files that Alchemy, Vite+ or oxlint load through it.

A local oxlint plugin (`tooling/oxlint/isagentready.ts`) bans `throw` and `try`. Oxlint has no `no-restricted-syntax` rule.

### Packages without Effect

`packages/ui` and `packages/i18n` do not use Effect. `vite.config.ts` turns off the Effect API rules for these two packages only. The other rules apply.

The root `tsconfig.json` includes `@cloudflare/workers-types`. These types add an overload of `Element.append` that takes a `ReadableStream` or a `Response`. With this overload, tsrs rejects a call of `append` with more than one node. The DOM code of `packages/ui` uses `appendChild` for each node.

Storybook turns off the docgen of the React components. The docgen needs the TypeScript compiler API, and TypeScript 7 has no compiler API.

A test that needs a DOM sets `// @vitest-environment happy-dom` at the top of the file. Happy-dom does no layout, so a chart test sets `clientWidth` on its container.

### Boundary rules

`.fallowrc.json` defines the zones. `tooling/fallow/architecture.jsonc` defines the import bans. Each zone covers all the files of its folder, not only `src/`. A file in `packages/scanner/internal/` is therefore in the zone `scanner`. A file belongs to the first zone that matches it. The three tool zones and the zone `test-lanes` come first, so they also hold the `vite.config.ts` files in their folders: `tools` (`tools/etl`, `tools/benchmarks`), `deploy-tool` (`tools/deploy`), `other-tools` (the rest of `tools/`) and `test-lanes` (`test/replay`, `test/selfscan`). The next zone, `config`, holds the other `vite.config.ts` files and has no rule.

| Rule | Mechanism |
| --- | --- |
| `packages/scanner` imports only `effect` and `parse5` | Zone `scanner` may import no other zone. The rule `scanner-imports-only-effect-and-parse5` bans the packages that the root installs. `unlisted-dependency` catches each other package, because the scanner lists only `effect` and `parse5`. |
| The scanner uses no Node built-in | The lint rules `import/no-nodejs-modules` and `no-restricted-globals` (`Buffer`, `process`, `global`) apply to `packages/scanner/src` (root `vite.config.ts`). The fallow rules do not catch an import such as `node:util`. |
| The scanner does no I/O | The rule `scanner-has-no-io` bans the effect classes `read`, `write`, `network`, `storage`, `process`, `shell` and `database`. |
| Alchemy only in `alchemy.run.ts` and in the entry modules of `apps/` | The rule `alchemy-only-in-entry-modules` bans `alchemy` and `@alchemy.run/*` in each zone of `packages/`, in `lib`, `app-code`, `tools`, `deploy-tool`, `other-tools` and `test-lanes`. An entry module is a file directly in `apps/*/src`. The stack tests in `test/stack` also import Alchemy. The replay lane deploys the stack through `test/stack/support/deployedApi.ts`. |
| `lib/` imports no product package | Zone `lib` may import no other zone. |
| `tools/` imports only packages and libraries | Zone `tools` may import `packages` and `lib`. Zone `deploy-tool` may import `lib`, and `alchemy.run.ts` may import it. Zone `other-tools` has no import rule. The Alchemy rule covers all three tool zones. The runtime API rule also covers `tools`. |
| Test lanes outside `test/stack` use the stack only through `test/stack` | Zone `test-lanes` (`test/replay`, `test/selfscan`) may import `stack-tests`, `app-code`, `scanner` and `lib`. It may not import `alchemy.run.ts` directly. |
| Packages do not use the Workers runtime API | The rule `no-runtime-api-in-packages` bans `cloudflare:workers`, `cloudflare:sockets` and `@cloudflare/workers-types` in each zone of `packages/`, in `lib` and `tools`. |

A package with its own zone (`scanner`, `monitoring`, `report`, `scan-page`, `rendering`) is not in the zone `packages`. Each import ban therefore lists each package zone.

A deliberate violation of each rule made fallow report a finding. This includes a file outside `src/`.

Limits of fallow 3.52.0:

- A rule pack can ban a list of imports. It cannot allow a list. The rule "imports only `effect` and `parse5`" therefore needs three mechanisms.
- A specifier in a rule pack is not a glob. The rule pack cannot ban all `node:` modules with one entry.
- A dependency of the root `package.json` is visible to each workspace. `unlisted-dependency` does not report it. The rule `scanner-imports-only-effect-and-parse5` closes this gap for the scanner.
- A rule pack checks only the files that an entry point reaches. An unreachable file is an `unused-file` finding, which fails the gate.

### Code health gates

`pnpm fallow` runs `fallow` without a command. This runs the dead code, duplication and health analyses on the complete tree. The dead code analysis also checks the boundary zones and the rule pack. The result does not depend on a diff base or on the branch.

- The command fails on each error rule of `.fallowrc.json` and on each function above the complexity limits. This includes test files.
- Duplication is a report, not a gate (`duplicates.threshold` is 0).
- The health tables (file scores, hotspots, change coupling, refactoring targets) are information. They do not fail the command.

Before 2026-12-04, `pnpm fallow` ran `fallow audit` without `--base`. That command compares with the merge base of the upstream branch, else of `origin/main`. The scope therefore depended on the checkout. In a detached checkout of the migration branch, the base was `main`, which holds the Elixir code. On a pushed branch without new commits, the scope was empty. `fallow audit` also gives only a warning for the complexity of a test file.

Before you open a pull request, run `fallow audit` with the base branch of the pull request. On the migration branch, the base is `origin/refactor/migrate-from-elixir`. The audit checks only the changed files. It also reports the styling and diff risk warnings, which `pnpm fallow` does not show. No CI job runs fallow at this time.

`fallow audit` uses `gate: "all"` (`.fallowrc.json`). The default gate `new-only` builds a snapshot of the base branch, and that snapshot fails when a change adds a rule pack. See the issue draft. The gate `all` is stricter: it fails on each finding in the changed files.

## Proof runs

All runs took place on 2026-12-02 on macOS (arm64) with Node 26.13.0, pnpm 11.28.5 and OrbStack as the Docker engine. "Measured" means that the value comes from the command output.

### 1. `pnpm check` and `pnpm test`

```text
$ pnpm check
pass: All 41 files are correctly formatted
pass: Found no warnings, lint errors, or type errors in 29 files

$ pnpm test
 Test Files  1 passed (1)
      Tests  3 passed (3)
```

Checks of the checks:

- A file with a type error, a `throw`, an `as` cast and a nested `Effect` makes `pnpm check` fail with one finding for each. A type error in `apps/web` also fails.
- A mutation of `fetchStatus` (a constant status) makes 2 of the 3 unit tests fail.
- `effect-tsgo tsc -p tsconfig.json --noEmit` (TypeScript 7.0.2) and `tsrs` report the same diagnostics on the workspace and on the injected errors. The comparison found no disagreement, so `docs/upstream/` has no tsrs draft.
- The exit codes differ on a type error with `noEmit`: tsc 7.0.2 returns 1, tsrs returns 2. The tsc of TypeScript `7.1.0-dev.20261202.1` also returns 2. tsrs follows TypeScript 7.1, so this is not a tsrs defect. A script must treat each non-zero exit code as a failure.

### 2. `alchemy dev` without credentials

The proof endpoints below (`/egress`, `/probes`, `/probe-runs`) existed only in phase 0. The scan pipeline replaced them; see [the scan pipeline](../architecture/scan-pipeline.md).

```sh
tooling/dev-without-credentials.sh --stage phase0-dev
```

The script removes the Cloudflare variables and sets `HOME` to an empty directory. Alchemy then cannot read a wrangler login or an Alchemy profile. The script links only `~/.docker/cli-plugins`, because the image build needs `buildx`. The first attempt without that link failed with `Failed to build image`.

Result (measured): `Done: 4 succeeded (25.6s)`. Each endpoint answered:

| Request | Response |
| --- | --- |
| `GET /health` | `200 {"status":"ok"}` |
| `GET /egress` | `200 {"url":"https://example.com/","status":200}`, from the container in Docker |
| `POST /probes`, then `GET /probes/:id` | `Completed` with the status 200 |
| `GET /probe-runs` | One row from the local D1 database |
| `GET /` on the website | `API health: 200 {"status":"ok"}`, rendered on the server through the service binding |

The TanStack Start dev server runs on the Vite of Vite+: the `vite` package resolves to `@voidzero-dev/vite-plus-core` for Alchemy and for TanStack Start.

The container bundle logs two `UNRESOLVED_IMPORT` warnings (`@vitejs/devtools/config`, `react-devtools-core`). Rolldown reads the barrel of `@alchemy.run/cloudflare`. The bundle is 2.0 MB and contains no Vite code, so the warnings have no effect.

### 3. The stack lane

```sh
pnpm test:stack
```

The lane deploys `alchemy.run.ts` with `@alchemy.run/test/Vitest` and `dev: true`, and tests through a typed `HttpApiClient`. Result (measured): 4 of 4 tests pass in 20.1 s. A mutation of `fetchStatus` (status + 1) makes the container test and the workflow test fail.

The lane serves the web Worker from a production build, not from the Vite dev server. `test/stack/vite.config.ts` runs `apps/web/scripts/build-check.ts` one time before the stack starts (`test/stack/support/webBuild.ts`, with `NODE_ENV=production`). `alchemy.run.ts` then deploys the Worker `Website` from `apps/web/dist` (`WEB_BUILD_DIR`), with the same name and the same bindings (`websiteEnv` of `apps/web/src/Website.ts`). Its entry is `server/lane-entry.js`, which the lane writes: it exports only the handler of `server.js`. The lazy chunks import shared code from `server.js`, so `server.js` also has named exports, and workerd refuses an export of the main module that is not a handler. A browser test thus loads the bundles of a deploy. On the dev server, one rankings page load was about 2 300 module requests, and on a loaded machine a page needed about 28 seconds before it reacted. The difference from a deploy: the server bundle comes from the build check, which keeps the `cloudflare:*` modules external, and Alchemy bundles it with Rolldown. A deploy builds it with the Cloudflare Vite plugin. `pnpm stack:dev` still uses the Vite dev server.

Two runs of the lane in two worktrees can run at the same time on one machine. Each run uses its own values:

| Value | Source |
| --- | --- |
| The ports of the start gate and of the fake providers | Each test process binds port 0 and keeps the port until it ends (`test/stack/support/laneServers.ts`) |
| The stage | `test_` and a hash of the worktree path and the test file path (`ALCHEMY_TEST_STAGE`). When the caller sets a stage, the lane adds a hash of that stage and the test file path |
| The Alchemy state, the local D1 and R2 data | `.alchemy` in the worktree |
| The ports of workerd | A free port that the system gives |
| The Docker container names | The worker name, with a suffix from the state |
| The local container image | `alchemy-dev/<container>:<hash of the build input>`: the same input gives the same image |

### 4. Deploy and destroy on Cloudflare

```sh
tools/deploy/bin/stack-deploy --stage phase0-proof --yes
tools/deploy/bin/stack-destroy --stage phase0-proof --yes
```

The run used the wrangler OAuth token of this machine through `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, set only in the process environment. The token has the scopes `workers_scripts`, `d1`, `containers` and `cloudchamber`. A token with these scopes is enough.

Deploy (measured): `Done: 5 succeeded (59.5s)`. The image push to the Cloudflare registry took 24.4 s. An update deploy took about 10 s.

Each part answered on `workers.dev`:

| Request | Response |
| --- | --- |
| `GET /health` | `200 {"status":"ok"}` |
| `GET /egress` | `200 {"url":"https://example.com/","status":200}`, 2.0 s with a cold container |
| `POST /probes`, then `GET /probes/:id` | `Completed`. 5 of 5 runs completed in 1 s to 4 s after the fixes below. |
| `GET /probe-runs` | The rows of the completed runs |
| `GET /` on the website | `API health: 200 {"status":"ok"}` |

Defects that the deploy found and that this change fixes:

1. The first workflow run died with `SchemaError: Expected @isagentready/scan-runner/ScanRunnerUnavailable`. A failure crosses the Durable Object RPC as a plain object, and the activity could not encode it. Fix: the Durable Object declares `errors: [FetchStatusError, ScanRunnerUnavailable]`. Alchemy then rebuilds the classes on the caller side. After the fix, a failed run ends as a typed `Failed` result.
2. The workflow then failed with `Container exited while waiting for port 3000`. Each run used its own Durable Object name, and each name needs its own container. With `maxInstances: 1`, the first container held the only slot, and `/egress` also failed. Fix: each caller uses one Durable Object name (`SCAN_RUNNER_HOST_NAME`). After the old containers stopped, 5 of 5 runs completed. `alchemy dev` has no instance limit, so this defect does not occur locally.
3. After a fresh deploy, the container application stays in the state `provisioning` for some minutes. During that time each call fails with `Container exited while waiting for port 3000`. The second deploy run measured about 3.5 minutes from the end of the deploy to the state `ready`. The first failure of the first run (defect 1) probably had the same cause (inferred). This is platform behavior. A scan path must retry, or wait for the state `ready` after a deploy.

The second deploy run, after the review fixes (`@effect/sql-d1` 4.2.0, `ON CONFLICT (id) DO NOTHING`), measured `Done: 5 succeeded (49.1s)`. After the provisioning delay, `/egress` answered 200, 5 of 5 probes completed, and D1 held 5 rows.

Destroy (measured): `Done: 5 succeeded (4.7s)` in the first run, `5.3s` in the second. The local state for the stage is gone. A check through the Cloudflare API found no Worker, D1 database, workflow, container application or Durable Object namespace of the stage.

The registry still held the image of the container. `alchemy destroy` does not delete a published image. The command `wrangler containers images delete` removed the image. After that, `wrangler containers images list` showed no image of the stage. Since 2026-12-03 the workspace uses `cf` for these commands: `cf containers images list` and `cf containers images delete`. See the issue draft.

## Open points

- The stack uses local state. `Cloudflare.state()` (`ALCHEMY_STATE=cloudflare`) needs `alchemy state bootstrap` one time. This phase did not test it.
- A container needs some minutes after a deploy before it answers. A preview stage test must wait for it.
- Each preview stage leaves a container image. The CI job that destroys a stage must delete the image until Alchemy does it.
- The deploy needs Docker on the machine that runs `alchemy deploy`, for the image build.
- The stack lane needs Docker. A CI runner without Docker cannot run it.
