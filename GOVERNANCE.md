# Governance

IsAgentReady.com is an open-source project under the AGPL-3.0 license.

## Roles

| Role | Who | Responsibilities |
| --- | --- | --- |
| Maintainer | [@BartWaardenburg](https://github.com/BartWaardenburg) | Owns the roadmap and the scoring methodology, reviews and merges pull requests, runs the production deploy, holds the Cloudflare and 1Password credentials, and handles security reports. |
| Contributor | Anyone | Opens issues and pull requests under [CONTRIBUTING.md](CONTRIBUTING.md). |

The project has one maintainer today.
The maintainer holds all access to the repository, the production stack and the deploy credentials.

## Decisions

- The maintainer makes the final decision on scope, design and the scoring methodology.
- A change to a score, a weight or a checkpoint needs a methodology version. See [docs/features/methodology.md](docs/features/methodology.md).
- Contributors can propose a change in an issue before they write code.
- Each change to `main` goes through a pull request and the required status check.
- A merge to `main` deploys to production. See "Deploys" in [CONTRIBUTING.md](CONTRIBUTING.md).

## Security

Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Adding maintainers

The maintainer can invite a contributor who has a record of sound reviews and merged work.
The new maintainer gets repository access first.
Access to the deploy credentials follows later, after a separate decision of the maintainer.
This file lists every maintainer.

## Conduct

All participants follow the [Code of Conduct](CODE_OF_CONDUCT.md).
