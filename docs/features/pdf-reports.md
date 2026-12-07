# PDF Reports Specification

> Current report request, generation, storage, and download contract. The implementation modules named below are authoritative if this document drifts.

## Purpose

A completed scan can be requested as a localized PDF after email verification. The request is durable and bound to one scan, one lead, and one locale. PDF artifacts are private and are served by the application only after signed-token verification.

## Authoritative modules

| Concern | Module |
|---|---|
| Durable request | `Isagentready.Scanning.ReportRequest` |
| Request and verification workflow | `Isagentready.Scanning.ReportRequestFlow`, `Isagentready.Leads`, `IsagentreadyWeb.LeadController` |
| Background generation | `Isagentready.Scanning.Jobs.ReportJob` |
| PDF rendering and upload | `Isagentready.Scanning.ReportGenerator` |
| Artifact persistence and ready email | `Isagentready.Scanning` |
| Signed download | `IsagentreadyWeb.ReportController` |
| Storage adapter | `Isagentready.UploadService` |
| PDF template | `IsagentreadyWeb.ReportHTML` and `report_html/report.html.heex` |

## Durable request contract

`ReportRequest` is the workflow identity. It stores `scan_id`, `lead_id`, `locale`, and a `pending` or `completed` status. The database uniqueness constraint on scan and lead makes repeated requests idempotent. A completed request can enqueue a fresh access email without regenerating the artifact.

`Report` remains the generated artifact record. It stores the private storage key, byte size, scan and lead relation, and download count. It is not the request state machine.

## Request and verification flow

1. `ReportRequestFlow.request/3` rate-limits the caller, validates the lead parameters, finds or creates the lead, and creates or reuses the durable request.
2. A pending request queues a verification email whose Phoenix token contains both `lead_id` and `report_request_id`.
3. `Leads.verify_report_request/1` verifies the signed token and checks that the token identities still match the persisted request.
4. `LeadController.verify/2` queues generation only for the verified request. Legacy lead-only verification tokens remain readable for rolling-deployment compatibility, but they do not generate an old request implicitly.
5. A completed request queues another report-ready email instead of generating a duplicate artifact.

The request path never exposes the verification token or a report existence oracle in its UI response.

## Generation and completion

`ReportJob` receives `report_request_id`, loads the persisted request, and is a no-op when the request is already completed. Its queue is `reports`, its priority is 2, and it retries generation failures up to three attempts. The worker still accepts the previous scan and lead job shape as a bounded rolling-deployment compatibility path and resolves it to a `ReportRequest` before doing work.

For a pending request, the worker reuses an existing scan-and-lead artifact when present. Otherwise `ReportGenerator.generate/2` receives the `Scan` and the `ReportRequest`, renders the localized report, generates the PDF, and uploads it. Completion uses one database transaction to:

- lock the request;
- create or reuse the `Report` artifact;
- enqueue the report-ready email with a signed download URL;
- mark the request completed.

This transaction prevents a persisted artifact from becoming detached from request completion or ready-email delivery.

## Rendering contract

`ReportGenerator.report_input/2` adapts `PublicReport` into the PDF representation. It preserves the canonical category order: Discovery, Structured Data, Semantics, Agent Protocols, and Security. Recommendations are limited to core-score issues that contain a recommendation and are ordered by potential point gain before the PDF limit is applied.

The template is standalone HTML with inline print CSS and no client-side JavaScript. It uses a light theme with a white page background and print-readable text and status colors. The report includes the public score, category and checkpoint results, methodology context, prioritized recommendations, and comparison context. The Elixir report also shows available browser-task evidence. The TypeScript stack drops the browser probe (decision of 2026-12-03), so its PDF has no such section.

ChromicPDF is called with A4 dimensions, zero outer margins, printed backgrounds, the configured session pool, and a bounded timeout. The current ChromicPDF adapter returns a Base64 blob; the generator decodes it in memory and rejects invalid Base64 as `:invalid_pdf_data`.

## Private storage contract

The deterministic key is `reports/<request-date>/<report-request-id>.pdf`. The request identity, rather than a domain or email address, keeps the key stable and avoids personal data in object names.

The decoded PDF is written to a temporary file only for the upload adapter. `UploadService.upload_file/3` receives `application/pdf`, stores the object privately, and the temporary file is removed in an `after` block. Development and test can use local storage; production uses the configured private S3-compatible bucket.

## Signed inline download

The public route is `/:locale/reports/:token`. The token is a Phoenix token signed with the report ID and expires after seven days.

`ReportController.download/2` performs these steps in order:

1. verify the signed token;
2. load the report artifact;
3. read the private object through `UploadService.get_file_contents/1`;
4. respond with `application/pdf` and `Content-Disposition: inline`;
5. increment the download count after the response has been built.

The controller sends the application-read binary directly. It does not redirect to a pre-signed object-storage URL. Invalid, expired, missing, or unreadable reports redirect to the locale homepage with a bounded user-facing error and do not reveal private storage details.

## Runtime configuration

Rendering is enabled in the normal application configuration. Development disables it by default. Test enables it only when `REPORT_INTEGRATION=1`, so ordinary unit tests do not require Chromium while the Docker report integration exercises the real renderer.

Production renders through Cloudflare Browser Rendering (`RENDERING_BACKEND=cloudflare`), and the release image has no Chromium. The application starts ChromicPDF only for the `chromic_pdf` backend. See PDF and OG image rendering.

Report upload staging writes to `System.tmp_dir!/0` (`/tmp` in the release image) while the application runs as a non-root user.

## Verification boundary

Unit and contract tests cover request identity, verification tokens, idempotency, job compatibility, atomic completion, report input, private upload behavior, signed downloads, content disposition, and error redirects. The Docker report integration is the authoritative end-to-end gate for the real Chromium renderer, inline PDF structure, asset loading, and browser-probe interaction.

Last reviewed: 2026-08-30.
