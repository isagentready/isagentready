/** The card texts from the message catalog. The Worker runs this module, not the browser. */
import { m, type Locale } from "@isagentready/i18n";
import type { ScorecardConfig } from "./config.ts";

/** The texts of the card in one locale. `{version}` and `{time}` are filled in the browser. */
export const cardCopy = (locale: Locale): ScorecardConfig["copy"]["en"] => ({
  title: m.web_isagentready_report_0cf56f6f({}, { locale }),
  waiting: m.web_waiting_for_the_scan_result_23f10e8e({}, { locale }),
  scanning: m.default_scanning_e933f5c4({}, { locale }),
  running: m.web_the_scan_is_running_ask_for_bcd7ec91({}, { locale }),
  noScan: m.web_no_scan_of_this_site_yet_ca33ab97({}, { locale }),
  loadFailed: m.web_the_report_could_not_be_loaded_ea58ad6c({}, { locale }),
  canceled: m.web_the_tool_call_was_canceled_48375cce({}, { locale }),
  unsupported: m.web_this_card_cannot_show_this_report_dea2ad0d({}, { locale }),
  incomplete: m.web_incomplete_scan_dc63e558({}, { locale }),
  incompleteBody: m.web_the_scan_is_incomplete_so_the_06490169({}, { locale }),
  noIssues: m.web_no_priority_issues_16069f22({}, { locale }),
  notMeasurable: m.web_not_measurable_bd6f7669({}, { locale }),
  notApplicable: m.default_not_applicable_71bf4fd9({}, { locale }),
  unavailable: m.default_unavailable_71d96937({}, { locale }),
  scoreUnavailable: m.default_score_unavailable_ec5089d1({}, { locale }),
  categories: m.web_category_scores_196989e2({}, { locale }),
  fixFirst: m.web_fix_these_first_37fa53a7({}, { locale }),
  howToFix: m.rendering_how_to_fix_30169ad7({}, { locale }),
  grade: m.web_grade_3f78665e({}, { locale }),
  methodology: m.default_methodology_version_cb8cac3d({ version: "{version}" }, { locale }),
  scanned: m.default_scanned_time_5eb33f39({ time: "{time}" }, { locale }),
  fullReport: m.web_view_the_full_report_ae558c00({}, { locale }),
  high: m.web_high_priority_2c4f1e31({}, { locale }),
  medium: m.web_medium_priority_b5f0556c({}, { locale }),
});
