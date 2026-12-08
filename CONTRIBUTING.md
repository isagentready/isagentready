# Contributing to IsAgentReady.com

Thank you for contributing to IsAgentReady.com.

## Prerequisites

- Node 24.11.1 or later
- pnpm 11
- Docker (required for `tooling/dev-without-credentials.sh` and `pnpm test:stack`)

## Local setup

1. Fork and clone <https://github.com/isagentready/isagentready>.
2. Run `pnpm install`.
3. Verify your setup:

```bash
pnpm check
pnpm test
pnpm fallow
```

To run the local stack without a Cloudflare account:

```bash
tooling/dev-without-credentials.sh --stage local
```

## Coding conventions

- Use Effect 4 `Schema.TaggedError` with a namespaced tag (for example `@isagentready/db/DatabaseError`). Do not use `throw`, `try`, or a plain `Error`.
- Do not use `any` or `as` casts.
- Add explicit return types to exported functions.
- Use arrow functions and named exports. Default exports are allowed only where Alchemy, Vite+, oxlint, or Storybook requires them.
- Keep `packages/scanner` free of I/O and Node built-in modules. It imports only `effect` and `parse5`.
- Keep Alchemy imports inside `alchemy.run.ts`, top-level files of `apps/*/src`, and `test/stack`.
- Declare every new environment variable in `.env.schema`. `tools/env/test/contract.test.ts` fails if code reads an undeclared variable.
- Read installed library source code in `node_modules` when checking Effect or Alchemy APIs.

## Pull requests

1. Create a branch with a conventional prefix: `feat/<slug>`, `fix/<slug>`, `refactor/<slug>`, `docs/<slug>`, `test/<slug>`, or `chore/<slug>`.
2. Write a failing test before you change production code.
3. Run `pnpm check`, `pnpm test`, and `pnpm fallow`.
4. Run `pnpm test:stack` when your change touches `alchemy.run.ts`, Worker bindings, D1 migrations, or container runtimes.
5. Use conventional commit messages (`feat:`, `fix:`, `chore:`, `refactor:`, `test:`, `docs:`).
6. Open a pull request that states the problem, the change, and how you verified it.

## Fonts and assets

Each committed font file must have a licence that allows redistribution, such as the SIL Open Font License. Add a new font file to `NOTICE.md` and to `ALLOWED_FONT_OBJECTS` in `tooling/fonts/committed-fonts.ts`. `tooling/fonts/test/committed-files.test.ts` rejects a font file that is not on that list. See [NOTICE.md](NOTICE.md).

## Code of conduct

Participation in this project follows [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
