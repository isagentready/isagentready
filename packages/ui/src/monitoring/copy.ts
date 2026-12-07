/**
 * The copy of the monitoring components. A port of the parts of `IsagentreadyWeb.MonitoringCopy`
 * that the ported components use. A text with a Gettext msgid uses its message function. The
 * status copy is the localized literal text of the Elixir module.
 */
import { m } from "@isagentready/i18n";

export type MonitoringLocale = "en" | "nl";

type Text = (locale: MonitoringLocale) => string;

const message =
  (
    translate: (inputs: Record<string, never>, options: { locale: MonitoringLocale }) => string,
  ): Text =>
  (locale) =>
    translate({}, { locale });

/** The texts of the ownership recovery and the workspace sign-in. */
export const monitoringText = {
  verificationChoiceHeading: message(m.default_what_can_you_change_5bccb249),
  verificationChooseDns: message(m.default_i_can_change_domain_settings_ce5a1b91),
  verificationChooseFile: message(m.default_i_can_change_the_website_f4edaab6),
  verificationChooseMethod: message(m.default_choose_where_you_want_to_place_c0c80db7),
  verificationCopyFailed: message(m.default_could_not_copy_f72dad12),
  verificationCopyHandoff: message(m.default_copy_all_instructions_d80f4b82),
  verificationCopyLocation: message(m.default_copy_location_24bdc805),
  verificationCopySuccess: message(m.default_copied_2afe717b),
  verificationCopyValue: message(m.default_copy_verification_value_9c74f0b0),
  verificationDnsInstruction: message(m.default_keep_this_exact_value_in_the_d005e53c),
  verificationDnsLocation: message(m.default_name_or_host_fb710e39),
  verificationDomainExamples: message(
    m.default_for_example_through_cloudflare_godaddy_namecheap_1712ebdd,
  ),
  verificationDomainLabel: message(m.default_domain_24b258a7),
  verificationExactValue: message(m.default_verification_value_68bb9c8d),
  verificationExpiry: message(m.default_use_before_dd3b97b1),
  verificationFileInstruction: message(m.default_keep_this_exact_value_on_the_f00ccf6c),
  verificationFileLocation: message(m.default_expected_public_address_0b8fe1e4),
  verificationHandoffBody: message(m.default_copy_one_complete_note_for_your_bb99720f),
  verificationHandoffHeading: message(m.default_pass_this_on_6ff1836f),
  verificationMethodReplacementWarning: message(
    m.default_choosing_another_method_replaces_the_current_5f433181,
  ),
  verificationNonImpact: message(m.default_this_does_not_change_your_website_f8bcc8ae),
  verificationNotSure: message(m.default_not_sure_4ed98c6a),
  verificationNotSureBody: message(m.default_choose_domain_settings_if_you_can_57ba7366),
  verificationPurpose: message(m.default_why_confirm_that_you_manage_this_9b529685),
  verificationReportBackDns: message(m.default_tell_me_when_the_setting_is_1a7357bc),
  verificationReportBackFile: message(m.default_tell_me_when_the_file_is_e671e683),
  verificationRestoreHeading: message(m.default_restore_site_verification_38b66f89),
  verificationWebsiteExamples: message(m.default_by_yourself_or_with_help_from_2b889245),
  workspaceEmailLabel: message(m.default_workspace_email_9f13d170),
  workspaceOpenAction: message(m.default_open_my_workspace_0346e3e2),
  workspaceSending: message(m.default_sending_link_78b691e9),
  workspaceSignInBody: message(m.default_use_one_private_email_link_to_30f4936c),
  workspaceSignInHeading: message(m.default_already_have_a_workspace_6f8db9dc),
} as const satisfies Readonly<Record<string, Text>>;

type FirstCheckCopy = {
  readonly body: string;
  readonly eyebrow: string;
  readonly heading: string;
  readonly emailBoundary: string;
  readonly frequencyLabel: string;
  readonly frequencyNote: string;
  readonly mobileStep: string;
  readonly nextCheckLabel: string;
  readonly nextCheckPrefix: string;
  readonly progressLabel: string;
  readonly viewStartingResult: string;
  readonly frequency: string;
  readonly steps: ReadonlyArray<string>;
};

type FirstCheckTexts = Omit<FirstCheckCopy, "frequency"> & {
  readonly frequencies: Readonly<Record<"daily" | "weekly", string>>;
};

const firstCheckTexts: Readonly<Record<MonitoringLocale, FirstCheckTexts>> = {
  en: {
    body: "Changes will appear here after the first scheduled check.",
    eyebrow: "Setup complete",
    heading: "Monitoring is active",
    emailBoundary: "We will only email when an important selected result changes or needs action.",
    frequencyLabel: "Rhythm",
    frequencyNote: "Not continuous monitoring and no email after every check.",
    mobileStep: "Step 5 of 5",
    nextCheckLabel: "First scheduled check",
    nextCheckPrefix: "Around",
    progressLabel: "Monitoring setup progress",
    viewStartingResult: "View starting result",
    frequencies: { daily: "Daily scheduled checks", weekly: "Weekly scheduled checks" },
    steps: [
      "Email confirmed",
      "Site management confirmed",
      "Starting point chosen",
      "Alerts chosen",
      "Monitoring active",
    ],
  },
  nl: {
    body: "Wijzigingen verschijnen hier na de eerste geplande controle.",
    eyebrow: "Installatie voltooid",
    heading: "Monitoring is actief",
    emailBoundary:
      "We e-mailen alleen wanneer een belangrijk geselecteerd resultaat verandert of aandacht nodig heeft.",
    frequencyLabel: "Ritme",
    frequencyNote: "Geen continue bewaking en geen e-mail na elke controle.",
    mobileStep: "Stap 5 van 5",
    nextCheckLabel: "Eerste geplande controle",
    nextCheckPrefix: "Rond",
    progressLabel: "Voortgang monitoring instellen",
    viewStartingResult: "Startresultaat bekijken",
    frequencies: {
      daily: "Dagelijkse geplande controles",
      weekly: "Wekelijkse geplande controles",
    },
    steps: [
      "E-mail bevestigd",
      "Sitebeheer bevestigd",
      "Startpunt gekozen",
      "Meldingen gekozen",
      "Monitoring actief",
    ],
  },
};

/** The copy of the first scheduled check. */
export const firstCheckCopy = (
  locale: MonitoringLocale,
  schedule: "daily" | "weekly",
): FirstCheckCopy => {
  const { frequencies, ...texts } = firstCheckTexts[locale];
  return { ...texts, frequency: frequencies[schedule] };
};

export type RunState =
  | "healthy"
  | "recovered"
  | "regression"
  | "methodology_changed"
  | "configure_alerts"
  | "run_failed"
  | "ownership_lost"
  | "paused"
  | "pending";

export type ResultKind = "current" | "previous" | "starting";

export type RunTone = "positive" | "attention" | "danger" | "pending" | "neutral";

type StateCopy = {
  readonly heading: string;
  readonly body: string;
  readonly boundary: string;
  readonly icon: string;
  readonly tone: RunTone;
};

const commonCopy = {
  en: {
    eyebrow: "Latest monitoring status",
    checkTimeLabel: "Latest check",
    nextCheckLabel: "Next scheduled check",
    timePrefix: "Around",
    progressLabel: "Monitoring setup progress",
    mobileStep: "Step 5 of 5",
    steps: [
      "Email confirmed",
      "Site management confirmed",
      "Starting point chosen",
      "Alerts chosen",
      "Monitoring active",
    ],
  },
  nl: {
    eyebrow: "Laatste monitoringstatus",
    checkTimeLabel: "Laatste controle",
    nextCheckLabel: "Volgende geplande controle",
    timePrefix: "Rond",
    progressLabel: "Voortgang monitoring instellen",
    mobileStep: "Stap 5 van 5",
    steps: [
      "E-mail bevestigd",
      "Sitebeheer bevestigd",
      "Startpunt gekozen",
      "Meldingen gekozen",
      "Monitoring actief",
    ],
  },
} as const;

const stateCopy: Readonly<Record<MonitoringLocale, Readonly<Record<RunState, StateCopy>>>> = {
  en: {
    healthy: {
      heading: "Selected results are on track",
      body: "The selected results matched your starting point at the latest check.",
      boundary: "This is a point-in-time check, not continuous monitoring.",
      icon: "ph-check-circle",
      tone: "positive",
    },
    recovered: {
      heading: "Selected results recovered",
      body: "A selected result that was worse has returned to your starting-point level.",
      boundary: "This recovery was confirmed during the latest scheduled check.",
      icon: "ph-arrow-counter-clockwise",
      tone: "positive",
    },
    regression: {
      heading: "Selected results need attention",
      body: "At least one selected result is worse than your starting point.",
      boundary: "Review the result to see what changed.",
      icon: "ph-warning",
      tone: "attention",
    },
    methodology_changed: {
      heading: "How readiness is measured changed",
      body: "This check used an updated readiness measurement.",
      boundary: "Review the result before treating it as an improvement or decline.",
      icon: "ph-arrows-clockwise",
      tone: "neutral",
    },
    configure_alerts: {
      heading: "Email notifications need attention",
      body: "Scheduled website checks can still run, but no confirmed email address is available for alerts.",
      boundary: "Email alerts stay off until a confirmed address is configured.",
      icon: "ph-envelope-simple",
      tone: "neutral",
    },
    run_failed: {
      heading: "Latest scheduled check could not finish",
      body: "No new result is available from this check.",
      boundary: "Your previous result remains available. Monitoring will try again later.",
      icon: "ph-x-circle",
      tone: "danger",
    },
    ownership_lost: {
      heading: "Site verification needs attention",
      body: "We could no longer confirm that you manage this site.",
      boundary: "Scheduled checks stay stopped until the site is confirmed again.",
      icon: "ph-shield-warning",
      tone: "danger",
    },
    paused: {
      heading: "Monitoring is paused",
      body: "No scheduled checks are running now.",
      boundary: "Your previous result remains available.",
      icon: "ph-pause-circle",
      tone: "neutral",
    },
    pending: {
      heading: "A scheduled check is in progress",
      body: "No new result is available from this check yet.",
      boundary: "Your previous result remains available.",
      icon: "ph-clock",
      tone: "pending",
    },
  },
  nl: {
    healthy: {
      heading: "Gekozen resultaten liggen op koers",
      body: "De gekozen resultaten kwamen bij de laatste controle overeen met je startpunt.",
      boundary: "Dit is een momentopname, geen continue bewaking.",
      icon: "ph-check-circle",
      tone: "positive",
    },
    recovered: {
      heading: "Gekozen resultaten zijn hersteld",
      body: "Een eerder verslechterd gekozen resultaat is terug op het niveau van je startpunt.",
      boundary: "Dit herstel is vastgesteld tijdens de laatste geplande controle.",
      icon: "ph-arrow-counter-clockwise",
      tone: "positive",
    },
    regression: {
      heading: "Gekozen resultaten vragen om aandacht",
      body: "Minstens één gekozen resultaat is slechter dan je startpunt.",
      boundary: "Bekijk het resultaat om te zien wat is veranderd.",
      icon: "ph-warning",
      tone: "attention",
    },
    methodology_changed: {
      heading: "De meting van gereedheid is gewijzigd",
      body: "Deze controle gebruikte een bijgewerkte meting van gereedheid.",
      boundary: "Bekijk het resultaat voordat je dit als vooruitgang of achteruitgang beoordeelt.",
      icon: "ph-arrows-clockwise",
      tone: "neutral",
    },
    configure_alerts: {
      heading: "E-mailmeldingen vragen om aandacht",
      body: "Geplande websitecontroles kunnen blijven werken, maar er is geen bevestigd e-mailadres voor meldingen.",
      boundary: "E-mailmeldingen blijven uit totdat een bevestigd adres is ingesteld.",
      icon: "ph-envelope-simple",
      tone: "neutral",
    },
    run_failed: {
      heading: "Laatste geplande controle kon niet worden afgerond",
      body: "Er is geen nieuw resultaat van deze controle beschikbaar.",
      boundary: "Je vorige resultaat blijft beschikbaar. Monitoring probeert het later opnieuw.",
      icon: "ph-x-circle",
      tone: "danger",
    },
    ownership_lost: {
      heading: "Siteverificatie vraagt om aandacht",
      body: "We konden niet meer bevestigen dat je deze site beheert.",
      boundary: "Geplande controles blijven gestopt totdat de site opnieuw is bevestigd.",
      icon: "ph-shield-warning",
      tone: "danger",
    },
    paused: {
      heading: "Monitoring is gepauzeerd",
      body: "Er worden nu geen geplande controles uitgevoerd.",
      boundary: "Je vorige resultaat blijft beschikbaar.",
      icon: "ph-pause-circle",
      tone: "neutral",
    },
    pending: {
      heading: "Een geplande controle is bezig",
      body: "Er is nog geen nieuw resultaat van deze controle.",
      boundary: "Je vorige resultaat blijft beschikbaar.",
      icon: "ph-clock",
      tone: "pending",
    },
  },
};

const viewResult: Readonly<Record<MonitoringLocale, Readonly<Record<ResultKind, string>>>> = {
  en: {
    current: "View this result",
    previous: "View previous result",
    starting: "View starting result",
  },
  nl: {
    current: "Dit resultaat bekijken",
    previous: "Vorig resultaat bekijken",
    starting: "Startresultaat bekijken",
  },
};

/** The boundary text of a state without a previous completed result. */
const missingResultBoundary: Readonly<
  Record<MonitoringLocale, Readonly<Partial<Record<RunState, string>>>>
> = {
  en: {
    run_failed: "No previous completed result is available. Monitoring will try again later.",
    paused: "No previous completed result is available.",
    pending:
      "No previous completed result is available. We will show one when this check finishes.",
  },
  nl: {
    run_failed:
      "Er is geen eerder afgerond resultaat beschikbaar. Monitoring probeert het later opnieuw.",
    paused: "Er is geen eerder afgerond resultaat beschikbaar.",
    pending:
      "Er is geen eerder afgerond resultaat beschikbaar. We tonen een resultaat zodra deze controle klaar is.",
  },
};

type ExistingRunCopy = (typeof commonCopy)[MonitoringLocale] &
  StateCopy & { readonly viewResult: string | null };

/** The copy of the latest scheduled check. Without a result, the copy has no result link. */
export const existingRunCopy = (
  locale: MonitoringLocale,
  state: RunState,
  result: ResultKind | null,
): ExistingRunCopy => {
  const copy = stateCopy[locale][state];
  return {
    ...commonCopy[locale],
    ...copy,
    boundary:
      result === null ? (missingResultBoundary[locale][state] ?? copy.boundary) : copy.boundary,
    viewResult: result === null ? null : viewResult[locale][result],
  };
};
