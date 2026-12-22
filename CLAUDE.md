# IsAgentReady.com

Technical readiness scanner for websites, built with TypeScript, Effect 4, TanStack Start, and Alchemy on Cloudflare.

## Commands

Node 24.11.1 or later, pnpm 11, and Docker for the runner containers.

```bash
pnpm install                 # Installs workspace dependencies, patches oxlint and tsrs, and writes the font data
pnpm generate                # Writes font data, builds the MCP App views and compiles the message catalog. pnpm check, test, fallow, test:stack, stack:dev and tools/deploy/bin/stack-deploy run it first
pnpm check                   # vp check --deny-warnings: format, lint and tsrs type check
pnpm test                    # vp test: unit tests of each package
pnpm test:stack              # Full stack tests in local workerd and Docker
pnpm scan <url>              # One scan with the local TypeScript scanner. See docs/development/scan-tool.md
pnpm fallow                  # Dead code, duplication, complexity and boundary rules
pnpm content:check           # No 1Password reference, numbered workers.dev host or personal e-mail address in a tracked file
pnpm test:parity             # The parity lane of the outbound transport. Needs OUTBOUND_TRANSPORT_RECORDINGS.
pnpm stack:dev               # varlock run -- alchemy dev with local state
tooling/dev-without-credentials.sh --stage <name>   # alchemy dev without Cloudflare credentials
ISAGENTREADY_ENV=preview tools/deploy/bin/stack-deploy --stage <name>   # Deploys a preview stage
ISAGENTREADY_ENV=preview tools/deploy/bin/stack-destroy --stage <name>  # Destroys a preview stage
pnpm api:contract            # Checks the OpenAPI contract against apps/api/contract/openapi.json
pnpm env:scan                # varlock scan: verifies no secret value is in a tracked file
```

Configuration and secrets follow `.env.schema` (Varlock). Copy `.env.stage.example` to configure a Cloudflare preview or production stage. Add every new configuration variable to `.env.schema` in the same change: `tools/env/test/contract.test.ts` fails otherwise.

The deploy and destroy scripts are not pnpm scripts: pnpm prints the arguments of a script in some messages. Call `tools/deploy/bin/stack-deploy` and `tools/deploy/bin/stack-destroy` directly. Do not pass a secret as an argument to any pnpm command.

Use the pinned `cf` (`pnpm exec cf`) for Cloudflare commands, never a global wrangler. Set `CF_SEND_TELEMETRY=false` in scripts. Local D1 runs through `tooling/d1/local.ts`.

A log line holds no token, e-mail address, or query string. See [docs/operations/observability.md](docs/operations/observability.md).

`tsrs` is the type gate. `tsc` is not a gate.

## Folders

- `apps/`: deployable units. `apps/api` (Worker), `apps/scan-runner` (containers), `apps/web` (TanStack Start Worker).
- `packages/`: product code. `packages/scanner` imports only `effect` and `parse5` and does no I/O. `packages/db` holds SQL migrations and queries. `packages/scan-progress` holds scan progress messages and the browser client, which imports no Effect. `packages/report` builds the public report and exports; it imports only `effect` and the scanner. See [docs/architecture/public-report.md](docs/architecture/public-report.md). `packages/mcp-app` holds the MCP App views, the bridge client and a fake host; its browser code imports no Effect. See [docs/architecture/mcp-app-views.md](docs/architecture/mcp-app-views.md).
- `lib/`: standalone libraries without product imports. `lib/outbound-transport` is the SSRF-safe HTTP transport for Node; see [docs/development/outbound-transport.md](docs/development/outbound-transport.md).
- `tools/`: command-line tools (`scan`, `benchmarks`, `deploy`, `env`).
- `alchemy.run.ts`: the stack definition. It imports the entry modules of the apps.
- `test/stack/`: full-stack integration tests.
- `tooling/`: oxlint plugin, fallow architecture rules, font scripts, local D1 helper, dev scripts, and the tests of the dependency patches (`tooling/patches`).

Alchemy imports are allowed only in `alchemy.run.ts`, in top-level modules of `apps/*/src`, in `test/stack`, and in `tooling/patches`. `tooling/patches` tests the patches in `patches/`. Code in a subfolder of `apps/*/src`, in `packages/`, and in `lib/` does not import Alchemy. Fallow boundary zones in `.fallowrc.json` and `tooling/fallow/architecture.jsonc` enforce these rules.

Each package has its own `vite.config.ts`. The root `vite.config.ts` holds lint and format rules for all packages.

## Conventions

- Errors are `Schema.TaggedError` with a namespaced tag, for example `@isagentready/db/DatabaseError`. Do not use `throw`, `try`, or a plain `Error`. Fail in the Effect error channel.
- No `any`. No `as` cast. Explicit return types on exported functions. Arrow functions. Named exports only. Default exports are allowed only where Alchemy, Vite+, oxlint, or Storybook requires them.
- Pin exact versions of `effect`, `alchemy`, and `@alchemy.run/*` in the catalog of `pnpm-workspace.yaml`.
- Read installed library source in `node_modules` (for example `node_modules/@alchemy.run/cloudflare/src` and `node_modules/effect/src`).
- Conventional commits: `feat:`, `fix:`, `chore:`, `refactor:`, `test:`, `docs:`.

## Methodology

New scans use methodology `2027-01`:

- An access gate checks whether the site serves readable content.
- Four headline categories: Access and discovery (35%), Readable content (35%), Interaction (15%), and Agent interfaces (15% when an interface is advertised).
- Five grade bands: F (0-39), D (40-59), C (60-74), B (75-89), A (90-100).
- Report contract 4.0.

See [docs/architecture/methodology-2027-01.md](docs/architecture/methodology-2027-01.md).
