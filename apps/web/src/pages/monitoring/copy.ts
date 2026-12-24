/**
 * The copy of the monitoring pages. Every text comes from `@isagentready/i18n`:
 * the keys of `MonitoringCopy.text/3` (`monitoringText`), the fields of its
 * copy functions (`monitoringCopy`), the Gettext messages of the
 * controllers, and the `web` messages of this port.
 */
import { m } from "@isagentready/i18n";
import { monitoringCopy } from "@isagentready/i18n/monitoring-copy";
import { monitoringText } from "@isagentready/i18n/monitoring-text";
import type { Locale } from "./paths.ts";

type Message = (inputs: never, options: { readonly locale: Locale }) => string;

const isMessage = (value: unknown): value is Message => typeof value === "function";

/** The text of a key of `MonitoringCopy.text/3`, or the key when it has no message. */
export const text = (key: string, locale: Locale, inputs: object = {}): string => {
  const message: unknown = Reflect.get(monitoringText, key);
  return isMessage(message) ? Reflect.apply(message, undefined, [inputs, { locale }]) : key;
};

/** The texts of the controllers and of this port, by key. */
const noticeMessages: Readonly<Record<string, (locale: Locale) => string>> = {
  proof_confirmed: (locale) => m.default_we_confirmed_control_of_this_site_bb4ae5a9({}, { locale }),
  proof_record_not_found: (locale) =>
    m.default_we_cannot_see_the_record_yet_0d23e0cb({}, { locale }),
  proof_file_not_found: (locale) =>
    m.default_we_could_not_open_the_verification_80c86e71({}, { locale }),
  proof_invalid: (locale) => m.default_we_found_the_verification_but_its_b438d31c({}, { locale }),
  proof_unsafe_target: (locale) =>
    m.default_we_could_not_safely_verify_this_5625630d({}, { locale }),
  proof_temporarily_unavailable: (locale) =>
    m.default_the_check_could_not_finish_try_9ddcee63({}, { locale }),
  proof_expired: (locale) => m.default_this_setup_link_has_expired_request_5c40e46c({}, { locale }),
  proof_wildcard_record: (locale) =>
    m.web_a_wildcard_dns_record_gives_this_e75f7ee8({}, { locale }),
  proof_resolvers_disagree: (locale) =>
    m.web_the_two_dns_resolvers_gave_different_f425ea9d({}, { locale }),
  private_setup_error: (locale) =>
    m.default_your_private_setup_access_could_not_b4124803({}, { locale }),
  field_same_email: (locale) => m.web_this_is_already_the_access_email_94edf795({}, { locale }),
  method_switched: (locale) =>
    `${monitoringCopy.verification_copy.switch_title({}, { locale })} ${monitoringCopy.verification_copy.switch_body({}, { locale })}`,
  scan_started: (locale) => monitoringCopy.starting_point_copy.scan_queued({}, { locale }),
};

/** The text of a notice key: a controller text or a key of `MonitoringCopy.text/3`. */
export const noticeText = (key: string, locale: Locale): string =>
  noticeMessages[key]?.(locale) ?? text(key, locale);

/** The copy of the e-mail link pages. */
export const linkText = {
  privateAccess: (locale: Locale): string =>
    m.default_private_monitoring_access_65768a6e({}, { locale }),
  confirmHeading: (locale: Locale): string =>
    m.default_confirm_monitoring_access_e40d6231({}, { locale }),
  confirmBody: (locale: Locale): string =>
    m.default_this_private_link_signs_you_in_c903bebb({}, { locale }),
  confirmButton: (locale: Locale): string =>
    m.default_open_private_monitoring_082652ee({}, { locale }),
  javascriptRequired: (locale: Locale): string =>
    m.default_javascript_is_required_to_confirm_this_518aea0a({}, { locale }),
  singleUse: (locale: Locale): string =>
    m.default_nothing_changes_until_you_confirm_this_a4ceb417({}, { locale }),
  invalidHeading: (locale: Locale): string =>
    m.default_invalid_or_expired_link_3641a1f2({}, { locale }),
  invalidBody: (locale: Locale): string =>
    m.default_this_private_link_is_no_longer_46175cb8({}, { locale }),
  requestLink: (locale: Locale): string =>
    m.default_request_a_new_private_link_3ec57f0a({}, { locale }),
  nothingChanged: (locale: Locale): string =>
    m.default_no_monitoring_settings_were_changed_73db5616({}, { locale }),
  confirmEmail: (locale: Locale): string => m.default_confirm_email_6aa0c15d({}, { locale }),
  emailVerified: (locale: Locale): string => m.default_email_verified_c41123bf({}, { locale }),
  confirmRecovery: (locale: Locale): string => m.default_confirm_recovery_86b35394({}, { locale }),
  notChangedYet: (locale: Locale): string =>
    m.default_this_page_has_not_changed_monitoring_771d31a6({}, { locale }),
  monitoring: (locale: Locale): string => m.default_monitoring_f3139ce5({}, { locale }),
  legacyHeading: (locale: Locale): string =>
    m.default_existing_api_monitoring_setup_7e9eacfa({}, { locale }),
  legacyBody: (locale: Locale): string =>
    m.default_use_the_management_token_from_your_4b0ce1e6({}, { locale }),
  legacyReplaces: (locale: Locale): string =>
    m.web_if_this_site_already_has_another_8bbe9fb1({}, { locale }),
  emailAddress: (locale: Locale): string => m.default_email_address_e8d25251({}, { locale }),
  managementToken: (locale: Locale): string => m.default_management_token_5297272d({}, { locale }),
  legacyContinue: (locale: Locale): string =>
    m.default_continue_with_email_access_78e9b588({}, { locale }),
  checkEmail: (locale: Locale): string => m.default_check_your_email_ac1e18ac({}, { locale }),
  legacyAccepted: (locale: Locale): string =>
    m.default_if_the_details_are_valid_we_5138e4ed({}, { locale }),
  invalidEmail: (locale: Locale): string =>
    m.default_enter_a_valid_email_address_a939a944({}, { locale }),
  legacyMissing: (locale: Locale): string =>
    m.default_enter_a_valid_email_address_and_16e37b03({}, { locale }),
  signOut: (locale: Locale): string => m.default_sign_out_a8c1eb2e({}, { locale }),
} as const;

/** Formats a Paraglide message function with optional inputs in `locale`. */
export const say = (
  message: (inputs: never, options: { readonly locale: Locale }) => string,
  locale: Locale,
  inputs: object = {},
): string => Reflect.apply(message, undefined, [inputs, { locale }]);

export { monitoringCopy };
