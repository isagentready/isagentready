/**
 * Port of `Isagentready.Scanning.WebsiteClassifier`: a heuristic industry
 * classification from page signals. The first tier that matches wins:
 *
 * 1. Schema.org types from JSON-LD.
 * 2. Keywords in the title, the meta description and the meta keywords.
 * 3. The domain suffix (`.edu`, `.gov`).
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { downcase } from "./elixir.ts";
import { flattenEntities, parseJsonLd } from "./html-metadata.ts";
import { asciiSpace } from "./regex.ts";
import { elementBlocks, indexFrom } from "./text-scan.ts";
import { parseUri } from "./uri.ts";

/** `@schema_type_map`: Schema.org type to industry. */
const schemaTypeIndustries: ReadonlyMap<string, string> = new Map([
  ["Product", "E-commerce"],
  ["Offer", "E-commerce"],
  ["ShoppingCenter", "E-commerce"],
  ["Store", "E-commerce"],
  ["NewsArticle", "News"],
  ["NewsMediaOrganization", "News"],
  ["SoftwareApplication", "Tech"],
  ["WebApplication", "Tech"],
  ["MobileApplication", "Tech"],
  ["SoftwareSourceCode", "Tech"],
  ["Course", "Education"],
  ["EducationalOrganization", "Education"],
  ["School", "Education"],
  ["CollegeOrUniversity", "Education"],
  ["GovernmentOrganization", "Government"],
  ["GovernmentService", "Government"],
  ["FinancialProduct", "Finance"],
  ["BankOrCreditUnion", "Finance"],
  ["FinancialService", "Finance"],
  ["JobPosting", "Jobs"],
  ["EmploymentAgency", "Jobs"],
  ["Restaurant", "Food"],
  ["FoodEstablishment", "Food"],
  ["FoodService", "Food"],
  ["Recipe", "Food"],
  ["SportsOrganization", "Sports"],
  ["SportsEvent", "Sports"],
  ["SportsTeam", "Sports"],
  ["RealEstateAgent", "Real Estate"],
  ["RealEstateListing", "Real Estate"],
  ["Residence", "Real Estate"],
  ["Hotel", "Travel"],
  ["LodgingBusiness", "Travel"],
  ["TouristAttraction", "Travel"],
  ["Airline", "Travel"],
  ["TravelAgency", "Travel"],
  ["MedicalOrganization", "Health"],
  ["MedicalClinic", "Health"],
  ["Hospital", "Health"],
  ["Physician", "Health"],
  ["Pharmacy", "Health"],
  ["InsuranceAgency", "Insurance"],
  ["Event", "Entertainment"],
  ["Movie", "Entertainment"],
  ["MusicGroup", "Entertainment"],
  ["VideoObject", "Entertainment"],
  ["TheaterEvent", "Culture"],
  ["Museum", "Culture"],
  ["PerformingArtsTheater", "Culture"],
  ["MovingCompany", "Logistics"],
  ["DeliveryEvent", "Logistics"],
  ["BroadcastService", "Telecom"],
]);

/** `@min_keyword_hits`. */
const minKeywordHits = 2;

const words = (text: string): ReadonlyArray<string> => Str.split(text, " ");

/** `@keyword_rules`, in priority order. */
const keywordRules: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ["E-commerce", words("shop store winkel webshop kopen bestellen products cart checkout")],
  ["News", words("nieuws news redactie journalist breaking headline")],
  ["Tech", words("software saas platform developer api cloud hosting")],
  ["Education", words("opleiding onderwijs cursus studie universiteit school leren")],
  ["Government", words("gemeente overheid rijksoverheid ministerie")],
  ["Finance", words("bank hypotheek beleggen financieel sparen lening")],
  ["Jobs", words("vacature baan werk carriere recruitment sollicit")],
  ["Food", words("restaurant eten recept bezorg maaltijd")],
  ["Health", words("gezondheid ziekenhuis huisarts apotheek zorg")],
  ["Insurance", words("verzekering polis premie schade")],
  ["Travel", words("reizen vakantie hotel vlucht boeken reis")],
  ["Sports", words("sport voetbal fitness wedstrijd")],
  ["Real Estate", words("woning huis koop huur makelaar vastgoed")],
  ["Energy", words("energie stroom gas zonnepanelen")],
  ["Entertainment", words("film muziek gaming entertainment stream")],
  ["Culture", words("museum theater kunst cultuur")],
  ["Telecom", words("telecom mobiel abonnement provider bellen")],
  ["Logistics", words("logistiek transport bezorging pakket")],
  ["Weather", words("weer weerbericht temperatuur")],
  ["Utilities", words("water afval riool nutsbedrijf")],
];

// ── Tier 1: Schema.org ───────────────────────────────────────────────────

const typesOf = (entity: Readonly<Record<string, unknown>>): ReadonlyArray<string> => {
  const type = entity["@type"];
  if (typeof type === "string") {
    return [type];
  }
  return Arr.isArray(type)
    ? Arr.filter(type, (item): item is string => typeof item === "string")
    : [];
};

const classifyBySchema = (html: string): string | null => {
  for (const type of Arr.flatMap(flattenEntities(parseJsonLd(html)), typesOf)) {
    const industry = schemaTypeIndustries.get(type);
    if (industry !== undefined) {
      return industry;
    }
  }
  return null;
};

// ── Tier 2: keywords ─────────────────────────────────────────────────────

const metaOpen = /<meta/gi;
const greaterPattern = />/g;
const quotePattern = /["']/g;
const contentPattern = new RegExp(`content${asciiSpace}*=${asciiSpace}*["']`, "gi");

const namePattern = (name: string): RegExp =>
  new RegExp(`name${asciiSpace}*=${asciiSpace}*["']${name}["']`, "gi");

/** The match positions of a global pattern in a text: `[start, end]` pairs. */
const matchSpans = (pattern: RegExp, text: string): ReadonlyArray<readonly [number, number]> =>
  Arr.map(Array.from(Str.matchAll(text, pattern)), (match) => [
    match.index ?? 0,
    (match.index ?? 0) + match[0].length,
  ]);

/**
 * The capture of
 * `~r/<meta[^>]*name\s*=\s*["']NAME["'][^>]*content\s*=\s*["'](.*?)["']/si`
 * (`Regex.run/2`), in linear time.
 *
 * The leftmost match starts at the first `<meta` of a tag that matches. The
 * name and the `content=` part must be in that tag, before its `>`. The
 * greedy `[^>]*` selects the last `content=` after the first name match whose
 * value has a closing quote somewhere after it. A later `<meta` before the
 * same `>` cannot match when the first one does not, so the scan tests one
 * `<meta` per `>`. Each tag is read once.
 */
const metaContent = (html: string, name: string): string => {
  const lastIndex = (quote: string): number =>
    Option.getOrElse(Str.lastIndexOf(quote)(html), () => -1);
  const lastQuote = Math.max(lastIndex('"'), lastIndex("'"));
  let from = 0;
  for (
    let start = indexFrom(metaOpen, html, from);
    start !== -1;
    start = indexFrom(metaOpen, html, from)
  ) {
    const tagStart = start + 5;
    const greater = indexFrom(greaterPattern, html, tagStart);
    const tag = Str.slice(html, tagStart, greater === -1 ? html.length : greater);
    const [firstName] = matchSpans(namePattern(name), tag);
    if (firstName !== undefined) {
      // A value with a closing quote after its opening quote.
      const valueStarts = Arr.filter(
        Arr.map(
          matchSpans(contentPattern, tag),
          ([contentStart, contentEnd]) => [contentStart, tagStart + contentEnd] as const,
        ),
        ([contentStart, valueStart]) => contentStart >= firstName[1] && lastQuote >= valueStart,
      );
      const chosen = valueStarts[valueStarts.length - 1];
      if (chosen !== undefined) {
        const valueStart = chosen[1];
        return Str.slice(html, valueStart, indexFrom(quotePattern, html, valueStart));
      }
    }
    if (greater === -1) {
      return "";
    }
    from = greater + 1;
  }
  return "";
};

const titleText = (html: string): string => {
  const [block] = elementBlocks(html, "title");
  return block === undefined ? "" : Str.slice(html, block.contentStart, block.contentEnd);
};

/** `extract_meta_text/1`. */
const metaText = (html: string): string =>
  downcase(
    `${titleText(html)} ${metaContent(html, "description")} ${metaContent(html, "keywords")}`,
  );

const classifyByKeywords = (html: string): string | null => {
  const text = metaText(html);
  let best: string | null = null;
  let bestHits = 0;
  for (const [industry, keywords] of keywordRules) {
    const hits = Arr.filter(keywords, (keyword) => Str.includes(keyword)(text)).length;
    if (hits > bestHits) {
      best = industry;
      bestHits = hits;
    }
  }
  return bestHits >= minKeywordHits ? best : null;
};

// ── Tier 3: domain suffix ────────────────────────────────────────────────

const classifyBySuffix = (url: string): string | null => {
  const host = parseUri(url).host ?? "";
  if (Str.endsWith(host, ".edu") || Str.endsWith(host, ".ac.uk")) {
    return "Education";
  }
  return Str.endsWith(host, ".gov") || Str.endsWith(host, ".overheid.nl") ? "Government" : null;
};

/**
 * `classify/2`: the industry of a website (for example `"E-commerce"`), or
 * `null` without a confident match.
 */
export const classifyWebsite = (html: string, url: string): string | null =>
  classifyBySchema(html) ?? classifyByKeywords(html) ?? classifyBySuffix(url);
