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

The API listens on `http://localhost:1337` and the website on `http://localhost:1338`. When a port is in use, the command takes the next free port. This stack has no monitoring secrets, so the monitoring API answers a write with HTTP 503.

## Coding conventions

- Use Effect 4 `Schema.TaggedError` with a namespaced tag (for example `@isagentready/db/DatabaseError`). Do not use `throw`, `try`, or a plain `Error`.
- Do not use `any` or `as` casts.
- Add explicit return types to exported functions.
- Use arrow functions and named exports. Default exports are allowed only where Alchemy, Vite+, oxlint, or Storybook requires them.
- Keep `packages/scanner` free of I/O and Node built-in modules. It imports only `effect` and `parse5`.
- Keep Alchemy imports inside `alchemy.run.ts`, top-level files of `apps/*/src`, and `test/stack`.
- Declare every new environment variable in `.env.schema`. `tools/env/test/contract.test.ts` fails if code reads an undeclared variable.
- Read installed library source code in `node_modules` when checking Effect or Alchemy APIs.

## Git conventions

- Branch names use a conventional prefix: `feat/<slug>`, `fix/<slug>`, `perf/<slug>`, `refactor/<slug>`, `docs/<slug>`, `test/<slug>`, or `chore/<slug>`.
- Commit messages and pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/). The types are `build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style` and `test`. The header has 100 characters at most. `commitlint.config.mjs` holds the rules, and the "Commit messages" workflow checks them.
- Put a refactor and a change of behavior in separate commits.
- The maintainer merges with a merge commit. Do not squash your branch for the merge.

## Developer Certificate of Origin

Each commit in a pull request must carry a sign-off by its author. With the sign-off, you agree to the [Developer Certificate of Origin](https://developercertificate.org/). It states that you wrote the change, or that you have the right to submit it under the project license.

Each commit must also have a signature, because `main` accepts signed commits only. Set up commit signing with GPG, SSH or S/MIME. See [the GitHub documentation on commit signature verification](https://docs.github.com/en/authentication/managing-commit-signature-verification).

Sign and sign off each commit with `git commit -S -s`. Git then adds this line to the message:

```text
Signed-off-by: Your Name <you@example.com>
```

The e-mail address must be the author address of the commit. The "Commit messages" workflow fails a pull request that has a commit without a matching sign-off. To fix one commit, run `git commit --amend -S -s`. To fix several commits, run `git rebase -S --signoff <base>`. Then push again.

## Pull requests

1. Create a branch as described in "Git conventions".
2. Write a failing test before you change production code.
3. Run `pnpm check`, `pnpm test`, and `pnpm fallow`.
4. Run `pnpm test:stack` when your change touches `alchemy.run.ts`, Worker bindings, D1 migrations, or container runtimes.
5. Open a pull request and fill in the template.

The template has three optional sections for work that the change leaves:

- "Not in this change": needed work that the change does not do. Link an issue for each item. The "Commit messages" workflow reads the links of each item in order and stops at the first valid one. One valid link for each item is sufficient. A link to this repository must name an open or closed issue, not a pull request. The workflow cannot read other repositories, so it accepts a link to another repository as written.
- "Possible follow-ups": ideas with no known need. These need no issue.
- "Known limits": intended behavior, or a limit that only a change of the design can remove. These need no issue.

### CI

The "CI" workflow runs these jobs on each pull request and on each push to `main`:

- "Check, test and fallow": gitleaks, the content checks, `pnpm check`, `pnpm test` and `pnpm fallow`.
- "Stack tests": `pnpm test:stack` in local workerd and Docker. This job is not required yet.
- "CI gate": passes only when each required job of the "CI" workflow passes.

A gate job cannot read the jobs of other workflows. Branch protection of `main` requires "Check, test and fallow" today. The plan is to require "CI gate" in its place. The checks of the other workflows stay required: "Dependency review", "Commit messages", "CodeQL" and its "Analyze" jobs.

The "Self-scan" workflow scans `https://isagentready.com` once each week with `pnpm scan --min-grade`. It fails when the grade falls below the minimum grade.

A change to a score, a weight or a checkpoint needs a methodology version and a decision of the maintainer. Open an issue first. See [docs/features/methodology.md](docs/features/methodology.md).

## Deploys

IsAgentReady.com is a website, not a package. It has no versioned releases.

- A merge to `main` goes to production within about an hour. A scheduled deploy on the maintainer's machine deploys the newest `main` once each hour. No deploy runs in GitHub Actions.
- Before the deploy, the scheduled deploy runs `pnpm install --frozen-lockfile` and `pnpm check`. A failure stops the deploy.
- After the deploy, two health checks run:
  - `tools/deploy/bin/stack-deploy` requests `/health/detailed` of the deployed Website Worker. The check passes on status 200 with `{"status":"ok"}`. The route also calls the API Worker.
  - The scheduled deploy requests pages on `https://isagentready.com` in English and Dutch, for example `/en/` and `/en/rankings`. Each page must give status 200.
- A failed check fails the deploy run, and the maintainer acts on it.
- A new D1 migration in `packages/db/migrations` stops the scheduled deploy. The maintainer deploys it by hand after a check of the migration.
- A change to a score, a weight or a checkpoint needs a decision of the maintainer before the merge. See "Pull requests" above.
- Treat each merge as a production change. Write the pull request so that the maintainer can see the effect on the live site.

## Contributions made with coding agents

You can use a coding agent to write a contribution. The same rules apply:

- You are the author. You must understand the change and explain it in review.
- Run the checks yourself and report the real result.
- Do not paste unchecked agent output into an issue or a review comment.

## Reporting issues

Use the issue forms. For a wrong scan result, give the scanned URL, the checkpoint, the result you expected and the evidence. For a security problem, do not open an issue: see [SECURITY.md](SECURITY.md).

## Fonts and assets

Each committed font file must have a licence that allows redistribution, such as the SIL Open Font License. Add a new font file to `NOTICE.md` and to `ALLOWED_FONT_OBJECTS` in `tooling/fonts/committed-fonts.ts`. `tooling/fonts/test/committed-files.test.ts` rejects a font file that is not on that list. See [NOTICE.md](NOTICE.md).

## Governance and conduct

[GOVERNANCE.md](GOVERNANCE.md) describes the roles and decisions. Participation in this project follows [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
