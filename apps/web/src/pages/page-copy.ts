/**
 * The copy of the contact, privacy and developer pages. `page-copy.json` is the source: edit it by
 * hand, in English and Dutch. It stays outside the message catalog, so the legal text is one
 * document per language. `test/privacy-facts.test.ts` checks the facts of the privacy statement.
 */
import type { Locale } from "@isagentready/i18n";
import type { SiteKey } from "../shell/site.ts";
import copy from "./page-copy.json";

type ContactCopy = (typeof copy.contact)["en"];
type PrivacyCopy = (typeof copy.privacy)["en"];

export const contactCopy = (locale: Locale): ContactCopy => copy.contact[locale];

export const privacyCopy = (locale: Locale): PrivacyCopy => copy.privacy[locale];

/** The date of the latest revision of the privacy statement. */
export const privacyLastUpdated: string = copy.privacyLastUpdated;

/** The page titles and descriptions of `ContactLive` and `PrivacyLive`. */
export const contactMeta = (
  locale: Locale,
): { readonly title: string; readonly description: string } => ({
  title: "Contact",
  description:
    locale === "nl"
      ? "Neem contact op met IsAgentReady over scans, ranglijsten, monitoring, de API of een correctie van een rapport."
      : "Get in touch with IsAgentReady about scans, rankings, monitoring, the API, or a correction to a report.",
});

export const privacyMeta = (
  locale: Locale,
): { readonly title: string; readonly description: string } =>
  locale === "nl"
    ? {
        title: "Privacyverklaring",
        description:
          "Wat IsAgentReady opslaat over gescande websites, e-mailadressen en monitoring, welke verwerkers worden gebruikt en welke rechten je hebt.",
      }
    : {
        title: "Privacy statement",
        description:
          "What IsAgentReady stores about scanned websites, email addresses and monitoring, which processors are used, and which rights you have.",
      };

/** The public profiles of the author, as `Isagentready.Author`. */
export const author = {
  name: "Bart Waardenburg",
  linkedin: "https://www.linkedin.com/in/bartwaardenburg",
  github: "https://github.com/BartWaardenburg",
  site: "https://waardenburg.dev",
} as const;

type DeveloperPage = (typeof copy.developer)["isagentready"]["en"];

/** The copy, the code examples and the probe commands of `DeveloperLive` for a site. */
export const developerPage = (site: SiteKey, locale: Locale): DeveloperPage =>
  copy.developer[site][locale];

type PageScanDocs = (typeof copy.developerPageScans)["en"] & {
  readonly startCommand: string;
  readonly latestCommand: string;
};

/** The page scan section of the developer page. WebMCP Audit has no page scans. */
export const pageScanDocs = (site: SiteKey, locale: Locale): PageScanDocs | null => {
  const { startCommand, latestCommand } = copy.developerPageScans;
  return site === "isagentready"
    ? { ...copy.developerPageScans[locale], startCommand, latestCommand }
    : null;
};
