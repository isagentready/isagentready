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

## Scope

In scope:

- SSRF or outbound transport bypasses in `lib/outbound-transport` and `apps/scan-runner`.
- Authentication, token signing, or access control issues in `apps/api`, `packages/monitoring`, and `packages/site-audits`.
- Webhook signature verification issues.
- Cross-site scripting, header injection, or data exposure in `apps/web` and `packages/rendering`.

Out of scope:

- Denial of service against third-party scanned sites.
- Findings that require physical access or compromised operator credentials.
