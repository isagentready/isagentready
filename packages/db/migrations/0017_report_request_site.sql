-- D1 schema, version 17: the site of a report request.
--
-- WebMCP Audit shows the Agent interfaces score as the headline of a report.
-- The report workflow renders the PDF after the request, so the request keeps
-- the site that the visitor used. Each existing request came from a site that
-- showed the site score, so the default is `isagentready`.

ALTER TABLE report_requests ADD COLUMN site TEXT NOT NULL DEFAULT 'isagentready'
  CHECK (site IN ('isagentready', 'webmcpaudit'));
