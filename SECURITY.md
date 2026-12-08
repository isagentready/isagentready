# Security Policy

## Reporting a vulnerability

Do not open a public GitHub issue at <https://github.com/isagentready/isagentready/issues> for a security vulnerability.

Use GitHub private vulnerability reporting on the Security tab of the repository:

- <https://github.com/isagentready/isagentready/security/advisories/new> ("Report a vulnerability")

If you cannot use GitHub private vulnerability reporting, send your report to `security@isagentready.com`.

Include:

- A clear description of the vulnerability and its impact.
- Steps to reproduce the issue, or a minimal proof of concept.
- Affected files, endpoints, or packages.

## Response timeline

- We acknowledge reports within 3 business days.
- We provide an assessment and a remediation plan within 10 business days.
- We coordinate disclosure after a fix is deployed.

## Supported versions

IsAgentReady.com has no versioned releases. The maintainer supports two things:

- The live site at <https://isagentready.com>, with its API and MCP server.
- The `main` branch of this repository. A merge to `main` deploys to production within about an hour.

A fix goes to `main` and reaches the live site with the next deploy. No older version gets a fix.

## Scope

In scope:

- SSRF or outbound transport bypasses in `lib/outbound-transport` and `apps/scan-runner`.
- Authentication, token signing, or access control issues in `apps/api`, `packages/monitoring`, and `packages/site-audits`.
- Webhook signature verification issues.
- Cross-site scripting, header injection, or data exposure in `apps/web` and `packages/rendering`.
- A workflow in `.github/workflows` that can leak a token or run code from a fork with write access.

Out of scope:

- Denial of service against third-party scanned sites.
- Findings that require physical access or compromised operator credentials.
- The scan result of a third-party site. Report a wrong result as a normal issue.

## Code scanning policy

- CodeQL analyzes the TypeScript code and the workflows on each pull request, on each push to `main` and once each week. Results show as code scanning alerts on the Security tab.
- OpenSSF Scorecard checks the repository practices once each week and on each push to `main`.
- actionlint and zizmor check each workflow on each pull request that changes `.github/`.
- gitleaks and the content checks of the CI job look for secrets and private data in each pull request.
- The dependency review fails a pull request that adds a dependency with a known high-severity advisory.

The maintainer triages a new alert within 10 business days. A dismissed alert has a written reason.

## Agent-instruction surface

`CLAUDE.md`, `AGENTS.md` and the files in `.claude/` instruct coding agents that work in this repository. A change to one of these files can change what an agent does on the maintainer's machine. `.github/CODEOWNERS` assigns these files to the maintainer, and the maintainer reviews each change to them. Report an instruction that makes an agent leak data or run an unsafe command as a vulnerability.

## Acknowledgments

We credit each reporter in the security advisory, unless the reporter asks us not to.
