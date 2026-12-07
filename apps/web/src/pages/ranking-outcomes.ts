import { m } from "@isagentready/i18n";
import type { UnrankedGroup } from "@isagentready/rankings-page/model";

export const groupTitles: Readonly<Record<UnrankedGroup, () => string>> = {
  "not-measurable": m.web_not_measurable_bd6f7669,
  incomplete: m.web_incomplete_scans_1c41c2b1,
  historical: m.web_earlier_methodology_not_ranked_1fe8efee,
};

const reasons: Readonly<Record<string, () => string>> = {
  access_challenge: m.web_the_site_presented_an_access_challenge_46eeef05,
  access_blocked: m.web_the_site_blocked_the_scan_22ef1297,
  access_error: m.web_the_scanner_could_not_access_the_ff7627e6,
  checker_failed: m.web_a_scan_check_failed_to_complete_621b9c36,
  contract_violation: m.web_the_scan_returned_invalid_evidence_f6a81660,
  not_measured: m.web_the_scan_has_too_few_measurements_9cb60d0a,
  no_applicable_evidence: m.web_no_measurements_applied_to_this_site_3c9d99e4,
};

export const outcomeReason = (reason: string | null): string | null =>
  reason === null ? null : (reasons[reason]?.() ?? null);
