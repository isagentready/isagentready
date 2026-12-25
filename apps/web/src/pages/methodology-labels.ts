/**
 * The labels of the methodology and checkpoint pages. Ports of the label functions of
 * `MethodologyLive`, `ScanHelpers.profile_label/1` and `Taxonomy.category_label/1`.
 */
import { m } from "@isagentready/i18n";
import type { BadgeVariant } from "@isagentready/ui/atoms/badge";

export const stageLabel = (stage: string): string =>
  stage === "find"
    ? m.methodology_find_c62a34f0()
    : stage === "read"
      ? m.methodology_read_66329e47()
      : m.methodology_act_d7ff2701();

export const stageSummary = (stage: string): string =>
  stage === "find"
    ? m.methodology_agents_can_reach_the_site_and_c1dfc83e()
    : stage === "read"
      ? m.methodology_agents_can_fetch_and_parse_the_39b0e8e4()
      : m.methodology_agents_can_finish_tasks_through_forms_050aacb4();

export const evidenceLabel = (type: string): string =>
  type === "measured_study"
    ? m.methodology_measured_study_b55c8dde()
    : type === "scanner_data"
      ? m.methodology_scanner_data_ff70c7c9()
      : m.methodology_recommendation_221be054();

export const mappingLabel = (mapping: string): string =>
  mapping === "full"
    ? m.methodology_direct_relation_03d73a7e()
    : mapping === "partial"
      ? m.methodology_supporting_relation_d73c392e()
      : m.methodology_no_ar_practice_795ded7c();

export const strengthVariant = (strength: string | null): BadgeVariant =>
  strength === "MUST" ? "coral" : strength === "SHOULD" ? "teal" : "subtle";

export const strengthLabel = (strength: string | null): string =>
  strength === "MUST"
    ? m.methodology_must_fe87b35a()
    : strength === "SHOULD"
      ? m.methodology_should_3e42a140()
      : strength === "MAY"
        ? m.methodology_may_02c377e8()
        : m.methodology_info_a6760a47();

export const strengthSourceLabel = (source: string | null): string =>
  source === "agentready"
    ? m.methodology_agentready_requirement_c0eac358()
    : source === "isagentready_policy"
      ? m.methodology_isagentready_priority_465c2285()
      : m.methodology_policy_information_2c5ae623();

export const scoreRoleLabel = (role: string): string => {
  switch (role) {
    case "gate":
      return m.web_access_gate_26e4b67c();
    case "headline":
      return m.web_headline_score_7c2475b1();
    case "core":
      return m.methodology_core_1053fe18();
    case "bonus":
      return m.methodology_bonus_bf556a26();
    case "hygiene":
      return m.scanner_web_security_hygiene_7794a6ec();
    case "usage_preference":
      return m.web_ai_usage_preference_6670d343();
    case "informational":
      return m.methodology_informational_41f01aaa();
    default:
      return role;
  }
};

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

const categoryLabels: ReadonlyMap<string, () => string> = new Map([
  ["access_discovery", m.scanner_access_and_discovery_d295a9ee],
  ["readable_content", m.scanner_readable_content_6d4d8afe],
  ["interaction", m.scanner_interaction_26d58a69],
  ["agent_interfaces", m.scanner_agent_interfaces_dc97bf10],
  ["discovery", m.default_ai_content_discovery_8382e3c2],
  ["structured_data", m.default_ai_search_signals_0758cefe],
  ["semantics", m.default_content_semantics_d93b8f4b],
  ["agent_protocols", m.default_agent_protocols_da5d0725],
  ["security", m.default_security_trust_aa081401],
]);

export const categoryLabel = (category: string): string =>
  categoryLabels.get(category)?.() ?? category;

/** `percent/1`: a weight as a whole percentage. */
export const percent = (weight: number): string => `${Math.round(weight * 100)}%`;
