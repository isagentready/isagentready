/** The catalog texts of a page report: the verify commands and the words for the home page. */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { Locale, VerifyTexts } from "../routes.ts";
import type { StoredPageScan } from "./stored-page-scan.ts";

/**
 * The catalog texts that name the home page, with the text for a page. A
 * test reads each text of each page checkpoint, in both locales, and fails
 * for a text that still names the home page.
 */
const pageTexts: ReadonlyMap<string, string> = new Map([
  [
    "Request the home page with the user agent of the scanner. Record the HTTP status and look at the page. A rule that allows only GPTBot does not admit the scanner.",
    "Request the page with the user agent of the scanner. Record the HTTP status and look at the page. A rule that allows only GPTBot does not admit the scanner.",
  ],
  [
    "Vraag de homepage op met de user-agent van de scanner. Noteer de HTTP-status en bekijk de pagina. Een regel die alleen GPTBot toestaat, laat de scanner niet toe.",
    "Vraag de pagina op met de user-agent van de scanner. Noteer de HTTP-status en bekijk de pagina. Een regel die alleen GPTBot toestaat, laat de scanner niet toe.",
  ],
  [
    "HTTP 2xx with the content of the home page, not a bot challenge",
    "HTTP 2xx with the content of the page, not a bot challenge",
  ],
  [
    "Add a Link header to the home page response that points to your API description.",
    "Add a Link header to the page response that points to your API description.",
  ],
  [
    "Voeg aan de response van de homepage een Link-header toe die naar je API-beschrijving verwijst.",
    "Voeg aan de response van de pagina een Link-header toe die naar je API-beschrijving verwijst.",
  ],
]);

/** A catalog text for a page. A text that does not name the home page stays. */
export const pageText = (text: string): string => pageTexts.get(text) ?? text;

/**
 * The Dutch text of each expected value of a failed page checkpoint. The
 * catalog has these values in English only. A test fails for a page
 * checkpoint whose value has no Dutch text.
 */
const dutchExpected: ReadonlyMap<string, string> = new Map([
  [
    "HTTP 2xx with the content of the page, not a bot challenge",
    "HTTP 2xx met de inhoud van de pagina, geen bot-challenge",
  ],
  [
    "Meaningful text content in the initial HTML response",
    "Betekenisvolle tekst in het eerste HTML-antwoord",
  ],
]);

/** The expected value of a failed checkpoint, for a page and in the locale of the report. */
export const pageExpected = (text: string, locale: Locale): string => {
  const expected = pageText(text);
  return locale === "nl" ? (dutchExpected.get(expected) ?? expected) : expected;
};

/** The crawlers of 1.2 whose access counts, with the group of all other agents. */
const crawlers =
  "OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User, Amazonbot";

/**
 * The verify texts that judge a page and not its site. The catalog text of
 * 1.2 names only a rule for the complete site. The catalog command of 5.1
 * requests the site over HTTPS, but the checkpoint judges the URL after the
 * redirects.
 */
const pageVerifications: ReadonlyMap<
  string,
  { readonly command?: string; readonly expect: Readonly<Record<Locale, string>> }
> = new Map([
  [
    "ia.ai-crawler-directives",
    {
      expect: {
        en: `No rule blocks this page, its URL after a redirect, or a page of the same site that it links to, for ${crawlers} or the * group`,
        nl: `Geen regel blokkeert deze pagina, de URL na een redirect, of een pagina van dezelfde site waarnaar zij linkt, voor ${crawlers} of de groep *`,
      },
    },
  ],
  [
    "ia.https",
    {
      command: "curl -sSL -o /dev/null -w '%{url_effective}\\n' https://{domain}/",
      expect: {
        en: "A URL that starts with https://, without a TLS error",
        nl: "Een URL die met https:// begint, zonder TLS-fout",
      },
    },
  ],
]);

/** Replaces each `from` with `to`. `to` is plain text: `$&` has no meaning in it. */
const replaced = (text: string, from: string, to: string): string =>
  Arr.join(Str.split(text, from), to);

/** One argument of a POSIX shell. A single quote is the only special character. */
const shellArgument = (value: string): string => `'${replaced(value, "'", "'\\''")}'`;

/**
 * The verify texts for the scanned page. The catalog commands request the
 * root or the robots.txt of the origin. Here the root becomes the URL of the
 * page, and a new page scan replaces the command that reads the site report.
 * The decoder of the stored scan checks the URL, so it has no character that
 * ends a JSON string.
 */
export const pageVerify = (
  catalog: VerifyTexts,
  stableId: string,
  locale: Locale,
  { domain, path, url }: Pick<StoredPageScan["scan"], "domain" | "path" | "url">,
  host: string,
): VerifyTexts => {
  const own = pageVerifications.get(stableId);
  const verify = {
    command: own?.command ?? catalog.command,
    expect: own?.expect[locale] ?? catalog.expect,
  };
  const origin = Str.slice(0, url.length - path.length)(url);
  const text = (value: string): string =>
    pageText(
      replaced(
        replaced(
          replaced(value, "https://{domain}/robots.txt", shellArgument(`${origin}/robots.txt`)),
          "https://{domain}/",
          shellArgument(url),
        ),
        "{domain}",
        domain,
      ),
    );
  return {
    command: verify.command === null ? null : text(verify.command),
    expect: verify.expect === null ? null : text(verify.expect),
    rescan: `curl -s -X POST https://${host}/api/v2/page-scans -H 'Content-Type: application/json' -d ${shellArgument(`{"url":"${url}"}`)}`,
  };
};
