/**
 * The e-mails of monitoring. Port of `Isagentready.Monitoring.Emails`. The
 * text comes from `@isagentready/i18n` by message identifier, with the
 * wording of the Elixir catalogs. The web Worker exchanges query tokens for link cookies.
 */
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { m } from "@isagentready/i18n";
import type { Locale } from "@isagentready/i18n";
import type { MonitoringAccessRequestRow, MonitoringAlertRow } from "@isagentready/db/Rows";
import { actionEmail, type Tone } from "./EmailLayout.ts";
import { MONITORING_SENDER, MonitoringConfig, type OutgoingEmail } from "./Services.ts";
import { arrayOf, fieldOf } from "./Values.ts";

type Purpose = MonitoringAccessRequestRow["purpose"];

const context = Effect.gen(function* () {
  const config = yield* MonitoringConfig;
  const now = yield* Clock.currentTimeMillis;
  return { baseUrl: config.baseUrl, year: DateTime.getPartUtc(DateTime.makeUnsafe(now), "year") };
});

/** Port of `URI.encode_www_form/1` for a token or an id. */
const formEncode = (value: string): string => Str.replace(/%20/g, "+")(encodeURIComponent(value));

const MAX_INLINE_LENGTH = 253;
const MAX_PRACTICES = 100;

const UNSAFE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0x06_1c, 0x06_1c],
  [0x20_0e, 0x20_0f],
  [0x20_2a, 0x20_2e],
  [0x20_66, 0x20_69],
];

const isUnsafeCodePoint = (code: number): boolean =>
  Arr.some(UNSAFE_RANGES, ([from, to]) => code >= from && code <= to);

const codePointOf = (point: string): number => Option.getOrElse(Str.codePointAt(0)(point), () => 0);

/** Bounds outside text for a subject line or body: no header breaks, controls or bidi overrides. */
const safeInline = (value: string, max: number = MAX_INLINE_LENGTH): string => {
  const clean: Array<string> = [];
  for (const point of value) {
    const code = codePointOf(point);
    if (code === 0x0a || code === 0x0d || code === 0x09) {
      clean.push(" ");
    } else if (!isUnsafeCodePoint(code)) {
      clean.push(point);
    }
  }
  return clean.length > max ? `${Arr.join(clean.slice(0, max), "")}…` : Arr.join(clean, "");
};

/** Removes header-breaking and control characters from an address field. */
const safeAddress = (value: string): string => {
  let result = "";
  for (const point of value) {
    if (!isUnsafeCodePoint(codePointOf(point))) {
      result += point;
    }
  }
  return result;
};

/** Port of `body_without_url/2`. */
const bodyWithoutUrl = (body: string, url: string): string =>
  Str.replace(/:$/, "")(Str.trim(Str.replaceAll(url, "")(body)));

const accessCopy = (
  purpose: Purpose,
  url: string,
  locale: Locale,
): { readonly subject: string; readonly body: string } => {
  const options = { locale };
  switch (purpose) {
    case "setup":
      return {
        subject: m.default_confirm_your_monitoring_email_d2ec304e({}, options),
        body: m.default_use_this_link_to_confirm_your_c6aafa89({ url }, options),
      };
    case "access":
      return {
        subject: m.default_open_your_monitoring_dashboard_180ece64({}, options),
        body: m.default_use_this_link_to_open_your_850f657c({ url }, options),
      };
    case "recovery":
      return {
        subject: m.default_recover_monitoring_access_5f7aacbd({}, options),
        body: m.default_use_this_link_to_recover_access_c8edff11({ url }, options),
      };
    case "reauth":
      return {
        subject: m.default_confirm_access_to_monitoring_0a947650({}, options),
        body: m.default_use_this_link_to_continue_with_32cc6d51({ url }, options),
      };
    case "change_email":
      return {
        subject: m.default_confirm_your_new_monitoring_email_465c1dd8({}, options),
        body: m.default_use_this_link_to_confirm_your_7309c6f1({ url }, options),
      };
    case "workspace":
      return {
        subject: m.default_open_your_monitoring_workspace_123ff6ad({}, options),
        body: m.default_use_this_link_to_open_your_563d2fa9({ url }, options),
      };
  }
};

/** The single-use access link e-mail. Port of `access_email/4`. */
export const accessEmail = (input: {
  readonly to: string;
  readonly locale: Locale;
  readonly purpose: Purpose;
  readonly rawToken: string;
}): Effect.Effect<OutgoingEmail, never, MonitoringConfig> =>
  Effect.map(context, ({ baseUrl, year }) => {
    const url = `${baseUrl}/${input.locale}/monitoring/access?token=${formEncode(input.rawToken)}`;
    const copy = accessCopy(input.purpose, url, input.locale);
    return {
      to: safeAddress(input.to),
      from: MONITORING_SENDER,
      subject: copy.subject,
      text: copy.body,
      html: actionEmail({
        locale: input.locale,
        baseUrl,
        year,
        eyebrow: m.default_monitoring_f3139ce5({}, { locale: input.locale }),
        title: copy.subject,
        body: bodyWithoutUrl(copy.body, url),
        action: { url, label: copy.subject },
        tone: "primary",
      }),
    };
  });

/** The security notice to the previous access address. Port of `access_email_changed/2`. */
export const accessEmailChanged = (input: {
  readonly to: string;
  readonly locale: Locale;
}): Effect.Effect<OutgoingEmail, never, MonitoringConfig> =>
  Effect.map(context, ({ baseUrl, year }) => {
    const options = { locale: input.locale };
    const subject = m.default_your_monitoring_access_email_changed_cdac2ce4({}, options);
    const body = Arr.join(
      [
        m.default_the_access_email_for_your_monitoring_12d74839({}, options),
        m.web_the_change_also_replaced_the_management_9cee54bb({}, options),
      ],
      " ",
    );
    return {
      to: safeAddress(input.to),
      from: MONITORING_SENDER,
      subject,
      text: body,
      html: actionEmail({
        locale: input.locale,
        baseUrl,
        year,
        eyebrow: m.default_security_notice_df666367({}, options),
        title: subject,
        body,
        tone: "danger",
      }),
    };
  });

const practicesOf = (payload: unknown): ReadonlyArray<unknown> =>
  arrayOf(fieldOf(fieldOf(payload, "standards_update"), "practices"));

const actionRequired = (payload: unknown): unknown =>
  fieldOf(fieldOf(payload, "standards_update"), "action_required");

const alertTone = (alert: Pick<MonitoringAlertRow, "kind" | "payload">): Tone => {
  switch (alert.kind) {
    case "recovery":
      return "success";
    case "methodology_changed":
      return actionRequired(alert.payload) === true ? "warning" : "success";
    case "regression":
    case "ownership_lost":
      return "danger";
  }
};

const practiceName = (practice: unknown, locale: Locale): string => {
  const name = fieldOf(practice, "name");
  if (name === undefined) {
    return m.default_new_practice_360a10e4({}, { locale });
  }
  return typeof name === "string" ? safeInline(name) : "";
};

const methodologyCopy = (
  payload: unknown,
  domain: string,
  locale: Locale,
): { readonly subject: string; readonly meaning: string } => {
  const options = { locale };
  const practices = practicesOf(payload);
  const required = actionRequired(payload);
  const attention = Arr.filter(practices, (practice) => {
    const status = fieldOf(practice, "status");
    return status === "fail" || status === "partial";
  });
  const included =
    required === true && !Arr.isReadonlyArrayEmpty(attention) ? attention : practices;
  const shown = included.slice(0, MAX_PRACTICES);
  const names = Arr.join(
    Arr.map(shown, (practice) => practiceName(practice, locale)),
    ", ",
  );
  if (required === true) {
    return {
      subject: m.default_new_ai_readiness_guidance_needs_attention_b8563950({ domain }, options),
      meaning: m.default_count_relevant_new_practice_needs_attention_c4572dc5(
        { count: included.length, practices: names },
        options,
      ),
    };
  }
  if (required === false && included.length > 0) {
    return {
      subject: m.default_you_re_up_to_date_with_4e5f33de({ domain }, options),
      meaning: m.default_your_site_already_follows_the_relevant_97481a9e(
        { practices: names },
        options,
      ),
    };
  }
  return {
    subject: m.default_ai_readiness_guidance_was_updated_for_bee5b96f({ domain }, options),
    meaning: m.default_we_updated_our_guidance_as_ai_aea0362a({}, options),
  };
};

const alertCopy = (
  alert: Pick<MonitoringAlertRow, "kind" | "payload">,
  domain: string,
  locale: Locale,
): { readonly subject: string; readonly meaning: string } => {
  const options = { locale };
  switch (alert.kind) {
    case "regression":
      return {
        subject: m.default_action_needed_selected_checks_got_worse_9677d11c({ domain }, options),
        meaning: m.default_one_or_more_results_you_chose_87424bab({}, options),
      };
    case "recovery":
      return {
        subject: m.default_good_news_selected_checks_recovered_for_effe03ba({ domain }, options),
        meaning: m.default_results_that_had_dropped_are_back_f361843e({}, options),
      };
    case "methodology_changed":
      return methodologyCopy(alert.payload, domain, locale);
    case "ownership_lost":
      return {
        subject: m.default_action_needed_confirm_site_access_for_597cc5f3({ domain }, options),
        // A failed proof and an expired proof have the same subject and next step, not the same cause.
        meaning:
          fieldOf(alert.payload, "reason") === "expired"
            ? m.web_your_confirmation_that_you_manage_this_8a02e3f1({}, options)
            : m.default_we_can_no_longer_confirm_that_a06ed617({}, options),
      };
  }
};

/** An alert e-mail without credentials. Port of `alert_email/4`. */
export const alertEmail = (input: {
  readonly to: string;
  readonly alert: Pick<MonitoringAlertRow, "kind" | "payload" | "inserted_at">;
  readonly site: { readonly id: string; readonly locale: Locale };
  readonly domain: string;
}): Effect.Effect<OutgoingEmail, never, MonitoringConfig> =>
  Effect.map(Effect.service(MonitoringConfig), ({ baseUrl }) => {
    const year = DateTime.getPartUtc(DateTime.makeUnsafe(input.alert.inserted_at), "year");
    const { locale } = input.site;
    const url = `${baseUrl}/${locale}/monitoring/${formEncode(input.site.id)}`;
    const domain = safeInline(input.domain);
    const copy = alertCopy(input.alert, domain, locale);
    const cta = m.default_open_your_private_monitoring_dashboard_be374665({}, { locale });
    return {
      to: safeAddress(input.to),
      from: MONITORING_SENDER,
      subject: copy.subject,
      text: `${copy.meaning}\n\n${cta}: ${url}`,
      html: actionEmail({
        locale,
        baseUrl,
        year,
        eyebrow: m.default_monitoring_update_f744194e({}, { locale }),
        title: copy.subject,
        body: copy.meaning,
        action: { url, label: cta },
        tone: alertTone(input.alert),
      }),
    };
  });

const confirmationEmail = (input: {
  readonly baseUrl: string;
  readonly year: number;
  readonly to: string;
  readonly locale: Locale;
  readonly subject: string;
  readonly body: string;
  readonly url: string;
}): OutgoingEmail => ({
  to: safeAddress(input.to),
  from: MONITORING_SENDER,
  subject: input.subject,
  text: input.body,
  html: actionEmail({
    locale: input.locale,
    baseUrl: input.baseUrl,
    year: input.year,
    eyebrow: m.default_confirmation_af73185e({}, { locale: input.locale }),
    title: input.subject,
    body: bodyWithoutUrl(input.body, input.url),
    action: { url: input.url, label: input.subject },
    tone: "primary",
  }),
});

/** The management-token recovery confirmation. Port of `recovery_email/3`. */
export const recoveryEmail = (input: {
  readonly to: string;
  readonly locale: Locale;
  readonly token: string;
}): Effect.Effect<OutgoingEmail, never, MonitoringConfig> =>
  Effect.gen(function* () {
    const rendering = yield* context;
    const url = `${rendering.baseUrl}/${input.locale}/monitoring/recovery?token=${formEncode(input.token)}`;
    const options = { locale: input.locale };
    return confirmationEmail({
      ...rendering,
      to: input.to,
      locale: input.locale,
      subject: m.default_confirm_monitoring_access_recovery_69ec84e8({}, options),
      body: m.default_confirm_monitoring_access_recovery_this_link_f5af8c77({ url }, options),
      url,
    });
  });

/** Renders a confirmation with the origin and year of its first attempt. */
export const renderChannelVerificationEmail = (input: {
  readonly to: string;
  readonly locale: Locale;
  readonly token: string;
  readonly baseUrl: string;
  readonly year: number;
}): OutgoingEmail => {
  const url = `${input.baseUrl}/${input.locale}/monitoring/email/verify?token=${formEncode(input.token)}`;
  const options = { locale: input.locale };
  return confirmationEmail({
    ...input,
    subject: m.default_confirm_monitoring_email_9a325fb9({}, options),
    body: m.default_confirm_this_email_for_monitoring_alerts_e4f8de5b({ url }, options),
    url,
  });
};

/** The e-mail channel confirmation. Port of `channel_verification_email/3`. */
export const channelVerificationEmail = (input: {
  readonly to: string;
  readonly locale: Locale;
  readonly token: string;
}): Effect.Effect<OutgoingEmail, never, MonitoringConfig> =>
  Effect.map(context, (rendering) => renderChannelVerificationEmail({ ...input, ...rendering }));
