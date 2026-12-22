/**
 * The texts of the scan page. Each function picks the message of `ScanLive` for a fact of the view
 * model; no function computes a score. The messages come from `@isagentready/i18n`.
 */
import { m } from "@isagentready/i18n";
import type {
  CategoryFigures,
  ComparisonView,
  FailureKind,
  LeadFieldError,
  ProfileView,
  TrainingExposure,
} from "@isagentready/scan-page/model";
import type { ScanStart } from "../../server/api-client.ts";

/** `category_summary/4`. */
export const categorySummary = (figures: CategoryFigures): string => {
  const { failed, partial, passed, skipped } = figures;
  if (failed === 0 && partial === 0) {
    if (passed > 0 && skipped > 0) {
      return m.default_all_applicable_checkpoints_passed_69965b7c();
    }
    return passed > 0
      ? m.default_all_checkpoints_passed_d0ac3523()
      : m.default_no_applicable_checkpoints_112de232();
  }
  if (partial === 0) {
    return m.default_count_failed_checkpoint_b202c8b0({ count: failed });
  }
  if (failed === 0) {
    return m.default_count_partial_checkpoint_b0def36a({ count: partial });
  }
  return m.default_failed_failed_partial_partial_772bc47f({ failed, partial });
};

/** `category_bonus_summary/1`. */
export const bonusSummary = (figures: CategoryFigures): string | null =>
  figures.bonus_opportunities > 0
    ? m.default_count_bonus_opportunity_fb398e27({ count: figures.bonus_opportunities })
    : null;

/** `checkpoint_score_role_label/1`. */
export const scoreRoleLabel = (role: string): string | null => {
  switch (role) {
    case "bonus":
      return m.default_bonus_evidence_fe0003d3();
    case "informational":
      return m.default_informational_41f01aaa();
    default:
      return null;
  }
};

/** `priority_from_status/1`. */
export const priorityOf = (status: string): "high" | "medium" | "low" => {
  if (status === "fail") {
    return "high";
  }
  return status === "partial" ? "medium" : "low";
};

/** `profile_label/1`. An unknown profile keeps its id. */
export const profileLabel = (profile: string): string => {
  switch (profile) {
    case "ai_search_visibility":
      return m.default_ai_search_visibility_afe7be35();
    case "browser_agent_usability":
      return m.default_browser_agent_usability_8ca744ba();
    case "api_tool_readiness":
      return m.default_api_and_tool_readiness_1fb1553e();
    case "agentic_commerce":
      return m.default_agentic_commerce_32bbcb03();
    default:
      return profile;
  }
};

/** `profile_score_text/1`. */
export const profileScoreText = (profile: ProfileView): string => {
  const { stored } = profile;
  if (stored === null) {
    return m.default_not_available_26bb30af();
  }
  if (stored.score === null) {
    return stored.applicable === false
      ? m.default_not_applicable_71bf4fd9()
      : m.default_not_available_26bb30af();
  }
  return `${stored.score}/100`;
};

/** `profile_applicability_text/2`. */
export const profileDetailText = (profile: ProfileView): string => {
  const { stored } = profile;
  if (stored === null) {
    return m.default_historical_result_94b4e4d4();
  }
  if (stored.applicable === false) {
    return m.default_no_applicable_checks_74fb475e();
  }
  return stored.earned !== null && stored.maximum !== null && stored.maximum > 0
    ? m.default_earned_of_maximum_points_461f2438({
        earned: stored.earned,
        maximum: stored.maximum,
      })
    : m.default_not_available_26bb30af();
};

/** `profiles_subtitle/1`. */
export const profilesSubtitle = (profile: string | null): string =>
  profile === null
    ? m.default_filter_the_detailed_results_by_purpose_838929e3()
    : m.default_filter_profile_1be18ee7({ profile: profileLabel(profile) });

/** `waf_context/1`. */
export const wafContext = (provider: string | null): string =>
  m.default_this_site_uses_provider_bot_protection_2bd62ddf({ provider: provider ?? "" });

/** `training_summary/1`. */
export const trainingSummary = (exposure: TrainingExposure): string => {
  const status =
    exposure.active === 0
      ? m.default_no_ai_training_protections_detected_your_500e6134()
      : exposure.active === exposure.total
        ? m.default_strong_ai_training_protections_in_place_c69542c6({ total: exposure.total })
        : m.default_active_of_total_ai_training_protection_2446cd29({
            active: exposure.active,
            total: exposure.total,
          });
  return exposure.common_crawl_found
    ? `${status} ${m.default_your_domain_appears_in_common_crawl_0601285b()}`
    : status;
};

/** What a scan reads: the whole site, or one page. */
export type ScanTarget = "site" | "page";

/** `failure_suggestions/1`. */
export const failureSuggestions = (
  kind: FailureKind | null,
  target: ScanTarget,
): ReadonlyArray<{ readonly title: string; readonly text: string | null }> => {
  switch (kind) {
    case "blocked":
      return [
        { title: m.default_this_site_actively_blocks_automated_and_8431c4ac(), text: null },
        {
          title: m.web_allow_our_scanner_287402bc(),
          text: m.web_let_the_isagentready_scanner_through_your_8f608c93(),
        },
        { title: m.default_a_site_that_blocks_all_bots_0239d5d8(), text: null },
      ];
    case "not_found":
      return [
        { title: m.default_check_if_the_domain_is_spelled_9f6a1dbd(), text: null },
        { title: m.default_make_sure_the_site_is_publicly_2c44cdf5(), text: null },
      ];
    default:
      return [
        {
          title:
            target === "page"
              ? m.web_check_the_url_of_the_page_2eadf752()
              : m.default_check_if_the_domain_is_correct_e64cd621(),
          text: null,
        },
        {
          title: m.web_allow_our_scanner_287402bc(),
          text: m.web_let_the_isagentready_scanner_through_your_8f608c93(),
        },
        {
          title: m.default_try_again_in_a_few_minutes_09fb6943(),
          text: m.web_timeouts_are_often_temporary_a_rescan_feef87d9(),
        },
      ];
  }
};

/** `comparison_unavailable_text/1`. */
export const comparisonUnavailable = (
  reason: Extract<ComparisonView, { readonly comparable: false }>["reason"],
): string => {
  switch (reason) {
    case "score_unavailable":
      return m.default_not_comparable_because_a_stable_core_94ed6792();
    case "evidence_unavailable":
      return m.default_not_comparable_because_detailed_evidence_is_6e9d2565();
    case "methodology_unavailable":
      return m.default_not_comparable_because_methodology_information_is_fedad7d1();
    case "methodology_changed":
      return m.default_not_comparable_across_methodology_versions_4146f5b7();
    default: {
      const exhaustive: never = reason;
      return exhaustive;
    }
  }
};

/** `signed_delta/1`. */
export const signedDelta = (delta: number): string => (delta > 0 ? `+${delta}` : String(delta));

/** `translate_scan_validation_error/1`: the English texts of the URL check. */
export const scanUrlError = (message: string): string => {
  switch (message) {
    case "Please enter a URL":
      return m.default_please_enter_a_url_45f9d4a9();
    case "Please enter a valid domain":
      return m.default_please_enter_a_valid_domain_bdc07d02();
    case "Cannot scan local or private addresses":
      return m.default_cannot_scan_local_or_private_addresses_313e3cbc();
    case "URL must use http:// or https://":
      return m.default_url_must_use_http_or_https_78a56276();
    case "URL must not contain credentials":
      return m.default_url_must_not_contain_credentials_e7efae46();
    case "URL is too long (max 2048 characters)":
      return m.default_url_is_too_long_max_2048_5e446427();
    case "URL has an invalid path":
      return m.web_url_has_an_invalid_path_7e4651b3();
    case "Path is too long (max 1024 characters)":
      return m.web_path_is_too_long_max_1024_41294fbe();
    default:
      return m.default_please_enter_a_valid_domain_bdc07d02();
  }
};

/** The minutes of `retry_after`, rounded up: a visitor who waits that long can scan again. */
const retryMinutes = (retryAfterSeconds: number): number =>
  Math.max(Math.ceil(retryAfterSeconds / 60), 1);

/** The scan limit text with the minutes of `retry_after`, at least 1. */
export const scanLimitText = (retryAfterSeconds: number): string =>
  m.default_you_ve_reached_the_scan_limit_e8994697({
    count: retryMinutes(retryAfterSeconds),
  });

/** The text of the hourly page scans of one site, with the minutes to wait. */
export const pageScanLimitText = (retryAfterSeconds: number): string =>
  m.web_too_many_page_scans_for_this_c73979b1({ count: retryMinutes(retryAfterSeconds) });

/** `translate_error/1` of the lead form fields. */
export const leadFieldError = (error: LeadFieldError): string => {
  switch (error.code) {
    case "blank":
      return m.errors_can_t_be_blank_17987333();
    case "format":
      return m.web_must_be_a_valid_email_address_2790fe26();
    case "too_long":
      return m.errors_should_be_at_most_count_character_463c90ce({ count: error.count ?? 0 });
    default: {
      const exhaustive: never = error.code;
      return exhaustive;
    }
  }
};

/** The field error of a scan start that did not start a scan, or `null` for a start. */
export const scanStartError = (start: ScanStart): string | null => {
  switch (start.kind) {
    case "started":
    case "cooldown":
      return null;
    case "invalid":
      return scanUrlError(start.message);
    case "rate-limited":
      return scanLimitText(start.retryAfterSeconds);
    default:
      return m.default_something_went_wrong_please_try_again_d3709005();
  }
};
