# Repository guide

`CLAUDE.md` is the source of truth for the stack, commands, folder boundaries, and coding conventions. Read it before making changes.

Short summary:

- Run `pnpm install`, then `pnpm check`, `pnpm test`, and `pnpm fallow` before each commit.
- `tsrs` is the type gate through `vp check`. `tsc` is not a gate.
- Errors are `Schema.TaggedError` values in the Effect error channel. Do not use `throw` or `try`.
- Alchemy imports are allowed only in `alchemy.run.ts`, top-level modules of `apps/*/src`, `test/stack`, and the tests of the dependency patches in `tooling/patches`.
- Read installed library source in `node_modules` for Alchemy and Effect APIs.
- `pnpm test:stack` and `tooling/dev-without-credentials.sh` require Docker for the runner containers.
- Declare every new configuration variable in `.env.schema`: `tools/env/test/contract.test.ts` fails otherwise.
- Use the pinned `cf` (`pnpm exec cf`, `CF_SEND_TELEMETRY=false`) for Cloudflare commands, not a global wrangler. Local D1 runs through `tooling/d1/local.ts`.
- A log line must hold no token, e-mail address, or query string (`docs/operations/observability.md`).

## Git

- Branch with a conventional prefix: `feat/`, `fix/`, `perf/`, `refactor/`, `docs/`, `test/` or `chore/`.
- Write conventional commit messages. `commitlint.config.mjs` holds the rules.
- Sign and sign off each commit with `git commit -S -s` (signature and Developer Certificate of Origin). See `CONTRIBUTING.md`.
- Fill in `.github/PULL_REQUEST_TEMPLATE.md`. Link an issue for each item under "Not in this change".
- A merge to `main` deploys to production within about an hour. See "Deploys" in `CONTRIBUTING.md`.
- A pushed branch is public at once. Never put a secret, an account ID, a 1Password reference or private scan data in a commit, a pull request or an issue.
