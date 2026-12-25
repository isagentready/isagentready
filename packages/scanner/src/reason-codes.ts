/**
 * The closed list of reason codes. A `reason_code` names why a checkpoint
 * failed or is partial. It never holds text from a scanned site. The
 * registry tests run every checker on hostile sites and fail on a reason
 * code outside this list.
 *
 * A reason code is a fixed code, or a family code: `reasonSlug(prefix,
 * reason)` with a reason from the closed list of the family or the text of a
 * fetch error from the closed lists of `fetch-errors.ts`.
 *
 * The fixed codes come from the source of the checkers, from the recorded
 * results of the Elixir scanner (the golden set) and from the hostile runs.
 */
import * as Arr from "effect/Array";
import {
  BodyTooLarge,
  type FetchError,
  InvalidCorsProbeOptions,
  InvalidJson,
  InvalidResponse,
  inspectReason,
  elixirReasonWord,
  RequestRefused,
  TransportError,
  transportReasons,
  UnexpectedStatus,
  UnsafeProtocolHeaders,
  UnsupportedFetcherOperation,
} from "./fetch-errors.ts";
import * as Str from "effect/String";
import { reasonSlug } from "./helpers.ts";

/** The reason codes that a checker writes as they are. */
export const fixedReasonCodes: ReadonlyArray<string> = [
  "acp_manifest_missing",
  "agent_api_key_scopes_missing",
  "agent_auth_metadata_incomplete",
  "agent_auth_metadata_missing",
  "agent_auth_readiness_incomplete",
  "agent_card_incomplete",
  "agent_card_invalid_json",
  "agent_card_legacy_version",
  "agent_card_missing",
  "agent_card_missing_fields",
  "agent_checkout_markers_missing",
  "agent_task_access_missing",
  "agent_task_access_read_only",
  "agent_task_access_unverified",
  "agent_task_scope_unknown",
  "agents_json_missing",
  "agents_md_missing",
  "ai_crawlers_all_disallowed",
  "ai_crawlers_path_restricted",
  "ai_crawlers_some_disallowed",
  "ap2_extension_missing",
  "api_catalog_linkset_entries_invalid",
  "api_catalog_linkset_missing",
  "api_catalog_missing",
  "api_link_discovery_unverified",
  "aria_hidden_focusable_content",
  "aria_hidden_on_body",
  "author_meta_only",
  "author_missing",
  "author_rel_only",
  "auto_submit_risky_form",
  "auto_submit_sensitive_form",
  "bot_access_blocked",
  "bot_access_challenge",
  "button_names_missing",
  "check_timed_out",
  "commerce_surface_not_detected",
  "content_contracts_missing",
  "content_usage_legacy_signal",
  "content_usage_missing",
  "csp_missing",
  "csp_trivial",
  "developer_docs_link_missing",
  "discovery_resource_links_unverified",
  "dns_aid_records_missing",
  "dns_aid_txt_only",
  "docs_code_not_language_tagged",
  "docs_link_not_a_page",
  "docs_link_not_found",
  "docs_pages_not_answering",
  "docs_pages_partly_answering",
  "document_title_empty",
  "document_title_generic",
  "document_title_missing",
  "document_title_too_long",
  "document_title_too_short",
  "entity_cross_references_missing",
  "entity_ids_missing",
  "faq_schema_mismatch",
  "faq_schema_missing",
  "faq_schema_no_valid_pairs",
  "form_autocomplete_missing",
  "form_labels_missing",
  "frame_protection_missing",
  "freshness_dates_missing",
  "freshness_modified_date_missing",
  "heading_empty_text",
  "heading_h1_missing",
  "heading_level_skipped",
  "headings_missing",
  "high_value_schema_incomplete",
  "high_value_schema_missing",
  "homepage_interstitial",
  "hsts_max_age_invalid",
  "hsts_max_age_short",
  "hsts_missing",
  "hsts_subdomains_missing",
  "https_certificate_invalid",
  "https_missing",
  "image_alt_missing",
  "json_ld_missing",
  "keyboard_navigation_issues",
  "landmarks_ambiguous_labels",
  "landmarks_missing",
  "landmarks_too_few",
  "lang_attribute_invalid",
  "lang_attribute_missing",
  "link_text_generic",
  "llms_txt_links_failed",
  "llms_txt_missing",
  "llms_txt_no_sampled_links",
  "markdown_negotiation_fetch_failed",
  "markdown_negotiation_http_error",
  "markdown_negotiation_incomplete",
  "markdown_negotiation_missing",
  "markdown_response_is_html",
  "markdown_wrong_content_type",
  "mcp_apps_resource_mime_invalid",
  "mcp_apps_resource_read_failed",
  "mcp_apps_ui_resources_missing",
  "mcp_discovery_legacy_path",
  "mcp_discovery_missing",
  "mcp_discovery_missing_fields",
  "mcp_live_endpoint_missing",
  "mcp_server_card_incomplete",
  "meta_robots_noindex",
  "meta_robots_restrictive",
  "missing_path_cross_origin_redirect",
  "missing_path_throttled",
  "missing_path_unexpected_status",
  "mpp_openapi_missing",
  "mpp_payment_info_missing",
  "nlweb_ask_missing",
  "nlweb_http_ask_only",
  "nlweb_mcp_ask_only",
  "nlweb_results_not_schema_org",
  "no_pricing_signal",
  "not_measured_timeout",
  "not_measured_unstable_response",
  "not_measured_unsupported",
  "oauth_discovery_incomplete",
  "oauth_discovery_missing",
  "oauth_protected_resource_incomplete",
  "oauth_protected_resource_missing",
  "openapi_missing",
  "openapi_no_operations",
  "openapi_operations_not_actionable",
  "openapi_swagger_2",
  "openapi_unparseable",
  "organization_schema_missing",
  "organization_schema_missing_properties",
  "page_http_error",
  "page_unreachable",
  "pricing_page_unreachable",
  "pricing_prices_not_in_html",
  "rate_limit_headers_invalid",
  "rate_limit_headers_legacy_only",
  "rate_limit_headers_mixed",
  "rate_limit_retry_after_invalid",
  "rate_limit_retry_after_missing_or_invalid",
  "referrer_policy_missing",
  "referrer_policy_unsafe_url",
  "robots_txt_inconclusive",
  "robots_txt_missing",
  "robots_txt_no_user_agent_group",
  "robots_txt_not_a_policy",
  "robots_txt_server_error",
  "robots_txt_wrong_content_type",
  "schema_validation_issues",
  "schema_validation_minor_issues",
  "sdk_cli_incomplete",
  "sdk_cli_mentioned_only",
  "sdk_cli_missing",
  "sdk_cli_publication_unclassified",
  "semantic_main_missing",
  "semantic_regions_missing",
  "site_identity_other_origin",
  "sitemap_integrity_failed",
  "sitemap_invalid",
  "sitemap_missing",
  "sitemap_not_advertised",
  "skills_index_empty",
  "skills_index_invalid_entries",
  "skills_index_legacy_entries",
  "skills_index_legacy_files",
  "skills_index_missing",
  "skills_index_schema_missing",
  "skills_index_skills_missing",
  "soft_404_detected",
  "ssr_no_visible_text",
  "ssr_spa_shell",
  "ssr_text_limited",
  "tool_definition_security_issues",
  "trust_pages_incomplete",
  "trust_pages_missing",
  "ucp_manifest_missing",
  "webmcp_form_annotations_weak",
  "webmcp_legacy_syntax",
  "webmcp_missing",
  "webmcp_surface_coverage_low",
  "webmcp_tool_definition_invalid",
  "widget_state_missing",
  "x402_challenge_missing",
  "x_content_type_options_invalid",
  "x_content_type_options_missing",
];

/** A family of reason codes: `reasonSlug(prefix, reason)`. */
export interface ReasonCodeFamily {
  readonly prefix: string;
  /** The reasons that the checker gives itself. A fetch error adds its own text. */
  readonly reasons: ReadonlyArray<string>;
}

const liveReasons: ReadonlyArray<string> = [
  "authentication_required",
  "cross_origin_redirect",
  "initialized_notification_rejected",
  "invalid_discover_cache_scope",
  "invalid_discover_cache_ttl",
  "invalid_discover_result",
  "invalid_discover_result_type",
  "invalid_error_behavior",
  "invalid_initialize_response",
  "invalid_json_rpc_envelope",
  "invalid_json_rpc_version",
  "invalid_legacy_fallback_status",
  "invalid_modern_capabilities",
  "invalid_probe_method",
  "invalid_resource_read_result",
  "invalid_resources_list",
  "invalid_sse_response",
  "invalid_tool_schema",
  "invalid_tools_list",
  "mismatched_response_id",
  "missing_protocol_version",
  "modern_discovery_error",
  "modern_protocol_header_mismatch",
  "modern_session_header_not_allowed",
  "no_safe_unauthenticated_get",
  "openapi_not_discovered",
  "read_only_handshake_and_listing",
  "resource_read_error",
  "response_status_not_documented",
  "sse_response",
  "sse_transport_not_safely_supported",
  "transport_error",
  "unauthenticated_get",
  "unexpected_http_status",
  "unexpected_media_type",
  "unsafe_legacy_context_headers",
  "unsafe_or_missing_endpoint",
  "unsupported_fetcher_operation",
  "unsupported_modern_version",
  "unsupported_transport_or_fetcher",
  "unverified_non_json_response",
  "verification_failed",
];

/** The families of reason codes, by the checker that writes them. */
export const reasonCodeFamilies: ReadonlyArray<ReasonCodeFamily> = [
  {
    prefix: "ai_catalog",
    reasons: [
      "cross_origin_redirect",
      "cross_origin_trust_manifest",
      "invalid_document",
      "invalid_entries",
      "invalid_entry",
      "invalid_media_type",
      "invalid_spec_version",
      "not_advertised",
      "too_many_entries",
    ],
  },
  {
    prefix: "api_error",
    reasons: [
      "cross_origin_api_server",
      "invalid_server_url",
      "json_without_error_fields_or_wrong_status",
      "no_api_path",
      "non_json_error",
      "paths_not_a_map",
      // The code is `api_error_soft_in_api`: `reasonSlug` removes the digits.
      "soft_404_in_api",
    ],
  },
  { prefix: "mcp_live", reasons: liveReasons },
  { prefix: "openapi_live", reasons: liveReasons },
  {
    prefix: "cors",
    reasons: [
      "api_response_unavailable",
      "dynamic_without_vary",
      "invalid_probe_response",
      "missing_vary_origin",
      "not_needed",
      "origin_behavior_unavailable",
      "origin_not_permitted",
      "preflight_constraints_not_permitted",
      "preflight_evidence_unavailable",
    ],
  },
];

/** One fetch error of each closed kind. */
const fetchErrors: ReadonlyArray<FetchError> = [
  ...Arr.map(transportReasons, (reason) => new TransportError({ reason })),
  ...Arr.map(RequestRefused.fields.reason.literals, (reason) => new RequestRefused({ reason })),
  ...Arr.map(InvalidResponse.fields.reason.literals, (reason) => new InvalidResponse({ reason })),
  new BodyTooLarge({ limit: 2_000_000 }),
  new UnexpectedStatus({ status: 404 }),
  new InvalidJson(),
  new InvalidCorsProbeOptions(),
  new UnsafeProtocolHeaders(),
  new UnsupportedFetcherOperation(),
];

/** The cause of a fetch error: the transport reason, or the word of its Elixir term. */
const fetchErrorCause = (error: FetchError): string =>
  error._tag === "@isagentready/scanner/TransportError"
    ? error.reason
    : (elixirReasonWord(error) ?? "unknown");

/** A text by which a checker passes a reason to `reasonSlug`, with the cause that it names. */
interface ReasonInput {
  readonly text: string | null;
  readonly cause: string;
}

/** The texts by which a checker passes a fetch error to `reasonSlug`. */
const fetchErrorInputs: ReadonlyArray<ReasonInput> = Arr.flatMap(fetchErrors, (error) => {
  const cause = fetchErrorCause(error);
  return [
    { text: inspectReason(error), cause },
    { text: elixirReasonWord(error) ?? "unknown", cause: elixirReasonWord(error) ?? "unknown" },
    { text: `{:request_failed, ${inspectReason(error)}}`, cause },
    { text: `probe_failed:${inspectReason(error)}`, cause },
  ];
});

/** Every reason that a checker of a family passes, with its cause. The first input of a code wins. */
const reasonInputs = (family: ReasonCodeFamily): ReadonlyArray<ReasonInput> => [
  { text: null, cause: "unknown" },
  ...Arr.map(family.reasons, (reason) => ({ text: reason, cause: reason })),
  ...fetchErrorInputs,
  ...Arr.map([401, 403, 407], (status) => ({
    text: `{:authentication_required, ${status}}`,
    cause: "authentication_required",
  })),
];

const familyCodes = (family: ReasonCodeFamily): ReadonlyArray<string> =>
  Arr.map(reasonInputs(family), (input) => reasonSlug(family.prefix, input.text));

/** Every listed reason code. */
export const listedReasonCodes: ReadonlySet<string> = new Set([
  ...fixedReasonCodes,
  ...Arr.flatMap(reasonCodeFamilies, familyCodes),
]);

/** What a reason code names: a fixed code, or the family of a checker and the cause of its failure. */
export type ReasonCodeParts =
  | { readonly kind: "fixed"; readonly code: string }
  | { readonly kind: "family"; readonly family: string; readonly cause: string };

const partsByCode: ReadonlyMap<string, ReasonCodeParts> = new Map<string, ReasonCodeParts>([
  ...Arr.flatMap(reasonCodeFamilies, (family) =>
    Arr.map([...reasonInputs(family)].reverse(), (input): readonly [string, ReasonCodeParts] => [
      reasonSlug(family.prefix, input.text),
      { kind: "family", family: family.prefix, cause: input.cause },
    ]),
  ),
  ...Arr.map(fixedReasonCodes, (code): readonly [string, ReasonCodeParts] => [
    code,
    { kind: "fixed", code },
  ]),
]);

/** The parts of a listed reason code, or `undefined` for a code outside the closed list. */
export const reasonCodeParts = (code: string): ReasonCodeParts | undefined => partsByCode.get(code);

const allInputs: ReadonlyArray<ReasonInput> = Arr.flatMap(reasonCodeFamilies, reasonInputs);

/** The cause of a reason word: the name of a cause, then the text of an input (first input wins). */
const causeByWord: ReadonlyMap<string, string> = new Map([
  ...Arr.map(allInputs, (input): readonly [string, string] => [
    Str.slice(reasonSlug("x", input.cause), 2),
    input.cause,
  ]),
  ...Arr.map([...allInputs].reverse(), (input): readonly [string, string] => [
    Str.slice(reasonSlug("x", input.text), 2),
    input.cause,
  ]),
]);

/**
 * The cause that a reason term of a checker names, for example `timeout` for
 * `%Req.TransportError{reason: :timeout}`. `undefined` when the term names no
 * listed cause.
 */
export const reasonTermCause = (term: string): string | undefined =>
  causeByWord.get(Str.slice(reasonSlug("x", term), 2));

/** Whether a reason code is in the closed list. */
export const isListedReasonCode = (code: string): boolean => listedReasonCodes.has(code);
