# Site audits

A site audit checks multiple public pages of a website for technical agent readiness and brings the findings together in one private report. The free homepage scan remains available.

## Customer flow

Open `/:locale/audits`, enter a website and choose a page allowance. Stripe handles a one-time payment. The server starts the audit only after a signed payment event matches the stored purchase.

The private report shows crawl coverage, page scores and grouped repair tasks. Each task contains affected URLs and evidence. Optional standards stay separate from core repairs. A shared symptom does not establish a template defect.

Customers can export a report to review and fix issues. They can save an order-specific private access link for another browser. Anyone holding that link can access the report and its included run actions. It is valid for one year; this does not delete the purchase or report after that period.

One recheck is included for fourteen days after initial completion. A failed run has a bounded retry allowance. Recheck comparisons use shared URLs and the same methodology version.

## Measurement and coverage

The audit uses the existing scanner checks. It does not execute LLM tasks or predict agent task success, citations or revenue. The site score is the equal-URL mean of the audited page headline scores. Incomplete evidence makes that mean unavailable.

Discovery follows public links and sitemaps within the validated site origin. Query URLs and sensitive action paths are excluded. Robots restrictions, transport failures and crawl limits remain visible. A discovered-page audit cannot guarantee that every page on the site was found.

## Operation

Payments, runs and reports use separate tables and a dedicated audit queue. They do not create public ranking entries or newsletter leads. Checkout stays unavailable without payment configuration.

See setup, [choices](site-audit-decisions.md) and measurement boundary.
