/**
 * The Markdown representations of the site pages for `Accept: text/markdown`. Ports of
 * `IsagentreadyWeb.SiteMarkdown` and `IsagentreadyWeb.MarkdownAccept`. The text equals the
 * Phoenix output byte for byte.
 */
import type { Locale } from "@isagentready/i18n";
import { aboutFaqs } from "../pages/about-faqs.ts";
import { author, contactCopy, privacyCopy, privacyLastUpdated } from "../pages/page-copy.ts";
import type { ShellConfig } from "../shell/context.ts";
import { siteBaseUrl, type Site } from "../shell/site.ts";

type Pair = readonly [en: string, nl: string];

const labels = {
  pages: ["Pages", "Pagina's"],
  rankings: ["Rankings", "Ranglijst"],
  developers: ["Developer hub", "Developer hub"],
  about: ["About and methodology", "Over en methodologie"],
  contact: ["Contact", "Contact"],
  privacy: ["Privacy", "Privacy"],
  endpoints: ["Agent endpoints", "Agent-endpoints"],
  mcpHeading: ["MCP server", "MCP-server"],
  mcpIntro: ["(Streamable HTTP). Tools available:", "(Streamable HTTP). Beschikbare tools:"],
  scanTool: [
    "submit a URL, get a full readiness report.",
    "dien een URL in en ontvang een volledig gereedheidsrapport.",
  ],
  resultsTool: [
    "look up cached results for a domain.",
    "haal gecachte resultaten voor een domein op.",
  ],
  rankingsTool: ["fetch the public rankings list.", "haal de openbare ranglijst op."],
  faq: ["Frequently asked questions", "Veelgestelde vragen"],
  methodologyBody: [
    "Every scan runs %{count} checkpoints under methodology %{version}. The headline score uses 4 weighted categories. Interaction and Agent interfaces count only when they apply to the site. Bonus, experimental and web security hygiene checks do not change the score. A site that blocks the scanner is not measurable and gets no score.",
    "Elke scan draait %{count} checkpoints onder methodologie %{version}. De totaalscore gebruikt 4 gewogen categorieën. Interactie en Agentinterfaces tellen alleen als ze op de site van toepassing zijn. Bonuscontroles, experimentele controles en controles op beveiligingshygiëne veranderen de score niet. Een site die de scanner blokkeert, is niet meetbaar en krijgt geen score.",
  ],
  weights: ["Category weights", "Categoriegewichten"],
} as const satisfies Readonly<Record<string, Pair>>;

const pick = (pair: Pair, locale: Locale): string => (locale === "nl" ? pair[1] : pair[0]);

const t = (key: keyof typeof labels, locale: Locale): string => pick(labels[key], locale);

/** `AgentResources.index_links/2`: the labelled discovery resources. */
const indexResources: ReadonlyArray<readonly [Pair, string]> = [
  [["API Catalog", "API Catalog"], "/.well-known/api-catalog"],
  [["AI Catalog", "AI Catalog"], "/.well-known/ai-catalog.json"],
  [["OpenAPI spec", "OpenAPI-specificatie"], "/openapi.json"],
  [["llms.txt", "llms.txt"], "/llms.txt"],
  [["MCP Server Card", "MCP Server Card"], "/mcp/server-card"],
  [["Legacy MCP discovery", "Legacy MCP-discovery"], "/.well-known/mcp.json"],
  [["A2A Agent Card", "A2A Agent Card"], "/.well-known/agent-card.json"],
  [["Agent Skills index", "Agent Skills index"], "/.well-known/agent-skills/index.json"],
  [["Authentication (auth.md)", "Authenticatie (auth.md)"], "/auth.md"],
];

/** The headline category weights of methodology 2027-01, in the order of the version. */
const categoryWeights: ReadonlyArray<readonly [string, number]> = [
  ["Access and discovery", 35],
  ["Readable content", 35],
  ["Interaction", 15],
  ["Agent interfaces", 15],
];

const links = (pairs: ReadonlyArray<readonly [string, string]>): string =>
  pairs.map(([label, url]) => `- [${label}](${url})`).join("\n");

const index = (base: string, locale: Locale): string => {
  const pages: ReadonlyArray<readonly [string, string]> = [
    [t("rankings", locale), `${base}/${locale}/rankings`],
    [t("developers", locale), `${base}/${locale}/developers`],
    [t("about", locale), `${base}/${locale}/about`],
    [t("contact", locale), `${base}/${locale}/contact`],
    [t("privacy", locale), `${base}/${locale}/privacy`],
  ];
  const tools: ReadonlyArray<readonly [string, string]> = [
    ["scan_website", t("scanTool", locale)],
    ["get_scan_results", t("resultsTool", locale)],
    ["get_rankings", t("rankingsTool", locale)],
  ];
  return `## ${t("pages", locale)}

${links(pages)}

## ${t("endpoints", locale)}

${links(indexResources.map(([label, path]) => [pick(label, locale), `${base}${path}`]))}

## ${t("mcpHeading", locale)}

\`POST ${base}/mcp\` ${t("mcpIntro", locale)}

${tools.map(([name, text]) => `- \`${name}\`: ${text}`).join("\n")}`;
};

/** `SiteMarkdown.home/2`. */
export const homeMarkdown = (site: Site, locale: Locale): string => {
  const base = siteBaseUrl(site);
  return locale === "nl"
    ? `# ${site.name}

> ${site.name} toont een score, drie doelprofielen en aanbevelingen
> voor toepasselijke websignalen. De statische score voorspelt geen succesvolle agenttaak.

## Zo werkt het

Vul een URL in. De scanner scoort 4 gewogen categorieën:

- **Toegang en vindbaarheid (35%)**: robots.txt, AI-crawlerregels, meta
  robots, sitemap en soft-404-hygiëne.
- **Leesbare inhoud (35%)**: door de server gerenderde inhoud, koppen, documenttitel,
  taal, alt-teksten, links, semantische structuur en Schema.org-data.
- **Interactie (15%)**: formulierlabels, autocomplete, toetsenbordnavigatie,
  knopnamen en widgetstatus. Telt alleen voor een pagina met interactieve elementen.
- **Agentinterfaces (15%)**: OpenAPI, live API- en MCP-verificatie,
  API-fouten en auth-metadata. Telt alleen als de site een interface aanbiedt.

Opkomende bestanden zoals llms.txt, experimentele protocollen en
webbeveiligingshygiëne staan apart en veranderen de score niet. Een site die de
scanner een botcontrole, een blokkade of een foutpagina geeft, is niet meetbaar:
de site krijgt geen score en geen cijfer.

Een volledige scan van een meetbare site geeft een score van 0 tot 100, een cijfer
van A tot F, drie doelprofielen en aanbevelingen per checkpoint. Gewichten en
cijferbanden zijn beleidskeuzes per versie.

${index(base, "nl")}

## Talen

- English: <${base}/en/>
- Nederlands: <${base}/nl/>
`
    : `# ${site.name}

> ${site.name} reports a score, three purpose profiles and recommendations
> for applicable web signals. The static score does not predict agent task success.

## How it works

Submit a URL. The scanner scores 4 weighted categories:

- **Access and discovery (35%)**: robots.txt, AI crawler directives, meta
  robots, sitemap, and soft-404 hygiene.
- **Readable content (35%)**: server-rendered content, headings, document
  title, language, image alt text, link text, semantic structure, and Schema.org data.
- **Interaction (15%)**: form labels, autocomplete, keyboard navigation,
  button names, and widget state. It counts only for a page with interactive elements.
- **Agent interfaces (15%)**: OpenAPI, live API and MCP verification, API
  errors, and auth metadata. It counts only when the site advertises an interface.

Emerging files such as llms.txt, experimental protocols, and web security hygiene
appear separately and do not change the score. A site that answers the scanner with
a bot challenge, a block, or an error page is not measurable: it gets no score and
no grade.

A complete scan of a measurable site returns a score from 0 to 100, a grade from A
to F, three purpose profiles, and per-checkpoint recommendations. Weights and grade
bands are versioned policy choices.

${index(base, "en")}

## Available languages

- English: <${base}/en/>
- Nederlands: <${base}/nl/>
`;
};

/** `SiteMarkdown.about/2`. */
export const aboutMarkdown = (site: Site, shell: ShellConfig, locale: Locale): string => {
  const base = siteBaseUrl(site);
  const weights = categoryWeights.map(([name, weight]) => `- ${name}: ${weight}%`).join("\n");
  const faq = aboutFaqs(site.key, shell.methodology.checkpointCount)
    .map((item) => `### ${item.question}\n\n${item.answer}`)
    .join("\n\n");
  const body = t("methodologyBody", locale)
    .replace("%{count}", String(shell.methodology.checkpointCount))
    .replace("%{version}", shell.methodology.version);
  return `# ${t("about", locale)}

${body}

## ${t("weights", locale)}

${weights}

## ${t("faq", locale)}

${faq}

${index(base, locale)}
`;
};

/** `SiteMarkdown.contact/2`. */
export const contactMarkdown = (site: Site, shell: ShellConfig, locale: Locale): string => {
  const copy = contactCopy(locale);
  const base = siteBaseUrl(site);
  const email =
    shell.contactEmail === null || shell.contactEmail === ""
      ? ""
      : `- ${copy.email_label}: <mailto:${shell.contactEmail}>\n`;
  return `# ${copy.heading}

${copy.intro}

## ${copy.channels_heading}

${email}- ${copy.linkedin_label}: <${author.linkedin}> (${copy.linkedin_body})
- ${copy.github_label}: <${author.github}> (${copy.github_body})
- ${copy.site_label}: <${author.site}> (${copy.site_body})

## ${copy.reports_heading}

${copy.reports_body}

## ${copy.agents_heading}

${copy.agents_body}

- [${copy.developers_link}](${base}/${locale}/developers)
- [${copy.auth_link}](${base}/auth.md)

## ${copy.privacy_heading}

${copy.privacy_body} [${copy.privacy_heading}](${base}/${locale}/privacy)
`;
};

/** `SiteMarkdown.privacy/2`. */
export const privacyMarkdown = (site: Site, locale: Locale): string => {
  const copy = privacyCopy(locale);
  const base = siteBaseUrl(site);
  const sections = copy.sections
    .map((section) => `## ${section.title}\n\n${section.body}`)
    .join("\n\n");
  return `# ${copy.heading}

${copy.updated_label}: ${privacyLastUpdated}

${copy.intro}

${sections}

## ${copy.contact_heading}

${copy.contact_body} [${copy.contact_link}](${base}/${locale}/contact)
`;
};

/** `SiteMarkdown.not_found/2`. */
export const notFoundMarkdown = (site: Site, path: string): string => {
  const base = siteBaseUrl(site);
  return `# 404 Not Found

\`${path}\` does not exist on ${site.name}.

Start from one of these indexes instead:

- [Sitemap](${base}/sitemap.xml)
- [llms.txt](${base}/llms.txt)
- [Developer hub](${base}/en/developers)
- [OpenAPI spec](${base}/openapi.json)
- [Home](${base}/en/)
`;
};

type MediaRange = { readonly type: string; readonly quality: number; readonly index: number };

const quality = (parameters: ReadonlyArray<string>): number => {
  const value = parameters
    .map((parameter) => parameter.trim().split("=", 2))
    .find(([name]) => name === "q")?.[1];
  if (value === undefined) {
    return 1;
  }
  const parsed = /^\d+(\.\d+)?$/.test(value) ? Number(value) : Number.NaN;
  return Number.isNaN(parsed) || parsed < 0 || parsed > 1 ? 0 : parsed;
};

/**
 * `MarkdownAccept.preferred?/1`: Markdown wins when it has a quality above zero and outranks
 * `text/html`, or comes first at the same quality. A bare `*\/*` never selects Markdown.
 */
export const prefersMarkdown = (accept: string | null): boolean => {
  const ranges: ReadonlyArray<MediaRange> = (accept ?? "").split(",").map((range, index) => {
    const [type = "", ...parameters] = range.trim().split(";");
    return { type: type.trim().toLowerCase(), quality: quality(parameters), index };
  });
  const markdown = ranges.find((range) => range.type === "text/markdown");
  const html = ranges.find((range) => range.type === "text/html");
  return (
    markdown !== undefined &&
    markdown.quality > 0 &&
    (html === undefined ||
      markdown.quality > html.quality ||
      (markdown.quality === html.quality && markdown.index < html.index))
  );
};

/** Merges additional field names into an earlier `Vary` header value without duplicates. */
export const mergeVary = (
  earlierVary: string | null,
  ...additions: ReadonlyArray<string>
): string => {
  const values = [...(earlierVary ?? "").split(","), ...additions]
    .map((value) => value.trim())
    .filter((value) => value !== "");
  if (values.includes("*")) {
    return "*";
  }
  return values
    .filter(
      (value, position) =>
        values.findIndex((other) => other.toLowerCase() === value.toLowerCase()) === position,
    )
    .join(", ");
};

/**
 * `MarkdownAccept.send_markdown/3`. Always appends `Accept` to `Vary`, after `earlierVary` when
 * provided.
 */
export const markdownResponse = (
  status: number,
  body: string,
  earlierVary: string | null,
): Response =>
  new Response(body, {
    status,
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      vary: mergeVary(earlierVary, "Accept"),
      "x-markdown-tokens": String(new TextEncoder().encode(body).length),
    },
  });
