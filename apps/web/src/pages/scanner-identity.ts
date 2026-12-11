/**
 * The copy and the change list of the scanner identity page. The page tells a site owner what to
 * allowlist: the user agents, the JA4 TLS fingerprint, and that the outbound IP addresses are not
 * fixed. `docs/development/scanner-identity.md` describes how to announce a change.
 */
import type { Locale } from "@isagentready/i18n";
import { scannerJa4 } from "@isagentready/outbound-transport/tls-profile";
import { auditUserAgent, scannerUserAgent } from "@isagentready/scanner/identity";
import { sourceCodeUrl } from "@isagentready/ui/layout/footer";

type Text = Readonly<Record<Locale, string>>;

/**
 * One change of the scanner identity. A `planned` entry announces a change before the deploy. The
 * deploy turns it into a `live` entry. The newest `live` entry holds the values that the code sends.
 */
export type IdentityChange = {
  readonly status: "planned" | "live";
  /** The planned date of the deploy, or the date that the change went live (YYYY-MM-DD). */
  readonly date: string;
  readonly summary: Text;
  readonly scannerUserAgent: string;
  readonly auditUserAgent: string;
  readonly ja4: string;
};

/**
 * The changes, newest first. Add an entry before the deploy of a change. The entries hold literal
 * values, so a test can compare the newest live entry with the values of the code.
 */
export const identityChanges: ReadonlyArray<IdentityChange> = [
  {
    status: "live",
    date: "2026-12-11",
    summary: {
      en: "We published this page. The TLS client settings are now fixed in the source code. The user agents and the JA4 fingerprint did not change.",
      nl: "We hebben deze pagina gepubliceerd. De TLS-clientinstellingen staan nu vast in de broncode. De user agents en de JA4-fingerprint zijn niet veranderd.",
    },
    scannerUserAgent: "Mozilla/5.0 (compatible; IsAgentReady/1.0; +https://isagentready.com)",
    auditUserAgent: "IsAgentReady/1.0 (+https://isagentready.com)",
    ja4: "t13d521100_b262b3658495_8e6e362c5eac",
  },
];

/** The values that the code sends now. */
export const currentIdentity = {
  scannerUserAgent,
  auditUserAgent,
  ja4: scannerJa4,
} as const;

/** The source file with the TLS client settings. */
export const tlsProfileUrl = `${sourceCodeUrl}/blob/main/lib/outbound-transport/src/TlsProfile.ts`;

/** The commit history of this file: a change of the identity is a commit here. */
export const identityHistoryUrl = `${sourceCodeUrl}/commits/main/apps/web/src/pages/scanner-identity.ts`;

const copy = {
  en: {
    title: "Scanner identity",
    description:
      "The user agents, the JA4 TLS fingerprint and the IP address policy of the IsAgentReady scanner, so you can allowlist it in a firewall or bot protection.",
    heading: "Scanner identity",
    lead: "How the IsAgentReady scanner identifies itself. Use these values to allowlist the scanner in your firewall or bot protection. When a firewall blocks the scanner, the report says “Not measurable”.",
    toc: "Contents",
    userAgentHeading: "User agent",
    scanUserAgentLabel: "Each scan request sends this User-Agent header:",
    auditUserAgentLabel: "The direct requests of a site audit send this User-Agent header:",
    userAgentNote:
      "Both values contain the product token IsAgentReady/1.0. A rule that matches IsAgentReady covers both.",
    ja4Heading: "TLS fingerprint (JA4)",
    ja4Label: "Each HTTPS request of the scanner has this JA4 fingerprint:",
    ja4Body:
      "The TLS client settings are fixed in the source code: TLS 1.2 and TLS 1.3, a fixed list of cipher suites, groups and signature algorithms, and no ALPN extension. A runtime update does not change them. A test measures the fingerprint at each change of the code and fails when the value changes.",
    ja4Source: "Read the TLS client settings",
    ipHeading: "IP addresses",
    ipBody:
      "The scanner has no fixed outbound IP addresses. The requests come from a shared cloud network, and the addresses change without notice. We do not publish a list. An allowlist by IP address does not work.",
    ipAdvice:
      "Match the user agent and the JA4 fingerprint together. A rule that matches both values is harder to imitate than a rule that matches one value.",
    changesHeading: "Changes",
    changesBody:
      "We announce each change of a user agent or of the JA4 fingerprint in this list before we deploy it. A planned change shows the new values and the date of the deploy, at least 7 days before the deploy. An urgent security update can need less notice. Then the entry shows on the day of the deploy.",
    changesHistory: "Follow the history of this list on GitHub",
    statusLabel: { planned: "Planned", live: "Live" },
    changeDate: "Date",
    changeValues: "Values after the change",
    scanLabel: "Scan user agent",
    auditLabel: "Audit user agent",
    ja4Short: "JA4",
  },
  nl: {
    title: "Scanneridentiteit",
    description:
      "De user agents, de JA4-TLS-fingerprint en het IP-adresbeleid van de IsAgentReady-scanner, zodat je hem kunt toestaan in een firewall of botbescherming.",
    heading: "Scanneridentiteit",
    lead: "Zo maakt de IsAgentReady-scanner zich bekend. Gebruik deze waarden om de scanner toe te staan in je firewall of botbescherming. Blokkeert een firewall de scanner, dan staat in het rapport “Niet meetbaar”.",
    toc: "Inhoud",
    userAgentHeading: "User agent",
    scanUserAgentLabel: "Elk scanverzoek stuurt deze User-Agent-header:",
    auditUserAgentLabel: "De directe verzoeken van een site-audit sturen deze User-Agent-header:",
    userAgentNote:
      "Beide waarden bevatten het producttoken IsAgentReady/1.0. Een regel die op IsAgentReady matcht, dekt beide.",
    ja4Heading: "TLS-fingerprint (JA4)",
    ja4Label: "Elk HTTPS-verzoek van de scanner heeft deze JA4-fingerprint:",
    ja4Body:
      "De TLS-clientinstellingen staan vast in de broncode: TLS 1.2 en TLS 1.3, een vaste lijst van cipher suites, groepen en handtekeningalgoritmen, en geen ALPN-extensie. Een update van de runtime verandert ze niet. Een test meet de fingerprint bij elke codewijziging en faalt als de waarde verandert.",
    ja4Source: "Lees de TLS-clientinstellingen",
    ipHeading: "IP-adressen",
    ipBody:
      "De scanner heeft geen vaste uitgaande IP-adressen. De verzoeken komen uit een gedeeld cloudnetwerk, en de adressen veranderen zonder aankondiging. We publiceren geen lijst. Een allowlist op IP-adres werkt niet.",
    ipAdvice:
      "Match de user agent en de JA4-fingerprint samen. Een regel die op beide waarden matcht, is moeilijker na te bootsen dan een regel die op één waarde matcht.",
    changesHeading: "Wijzigingen",
    changesBody:
      "We kondigen elke wijziging van een user agent of van de JA4-fingerprint in deze lijst aan voordat we hem uitrollen. Een geplande wijziging toont de nieuwe waarden en de datum van de uitrol, minstens 7 dagen van tevoren. Een dringende beveiligingsupdate kan een kortere termijn nodig hebben. Dan verschijnt de regel op de dag van de uitrol.",
    changesHistory: "Volg de geschiedenis van deze lijst op GitHub",
    statusLabel: { planned: "Gepland", live: "Actief" },
    changeDate: "Datum",
    changeValues: "Waarden na de wijziging",
    scanLabel: "User agent van scans",
    auditLabel: "User agent van audits",
    ja4Short: "JA4",
  },
} as const satisfies Record<Locale, Record<string, unknown>>;

export type ScannerIdentityCopy = (typeof copy)[Locale];

export const scannerIdentityCopy = (locale: Locale): ScannerIdentityCopy => copy[locale];
