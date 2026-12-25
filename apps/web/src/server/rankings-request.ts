/**
 * The request of one rankings view and its translation: the pure parts of
 * `rankings-page.ts`, without the bindings of the Worker, so a unit test can
 * reach them.
 */
import { m } from "@isagentready/i18n";
import type { HomeView, RankingsView, Row, UnrankedView } from "@isagentready/rankings-page/model";
import { PARAM_KEYS, type RawParams, rawParam } from "@isagentready/rankings-page/params";

/** The input of one view: bounded strings only. */
type RankingsRequest = {
  readonly locale: "en" | "nl";
  readonly industry: string | null;
  readonly site: "isagentready" | "webmcpaudit";
  readonly raw: RawParams;
};

export type RankingsLoad =
  | { readonly kind: "unranked"; readonly view: UnrankedView }
  | { readonly kind: "view"; readonly view: RankingsView }
  | { readonly kind: "not-found" }
  | { readonly kind: "unavailable" };

/** The data of the live sections of the home page. */
export type HomeLoad =
  | {
      readonly kind: "view";
      readonly view: HomeView;
      /** The time of the load, so the server and the browser show the same elapsed times. */
      readonly loadedAt: number;
    }
  | { readonly kind: "unavailable" };

/** The longest industry slug of the path that the API sees. The longest known slug has 13 characters. */
const MAX_INDUSTRY_LENGTH = 40;

const field = (input: unknown, key: string): unknown =>
  typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;

/** The request from untrusted input: unknown keys are dropped and each value is bounded. */
export const rankingsRequest = (input: unknown): RankingsRequest => {
  const raw = field(input, "raw");
  const industry = field(input, "industry");
  return {
    locale: field(input, "locale") === "nl" ? "nl" : "en",
    industry: typeof industry === "string" ? industry.slice(0, MAX_INDUSTRY_LENGTH) : null,
    site: field(input, "site") === "webmcpaudit" ? "webmcpaudit" : "isagentready",
    raw: Object.fromEntries(PARAM_KEYS.map((key) => [key, rawParam(field(raw, key))])),
  };
};

/** The path of the API call. Every value is URL-encoded. */
export const rankingsApiPath = (request: RankingsRequest): string => {
  const query = new URLSearchParams();
  for (const key of PARAM_KEYS) {
    const value = request.raw[key];
    if (value !== undefined) {
      query.set(key, value);
    }
  }
  if (request.site === "webmcpaudit") {
    query.set("site", "webmcpaudit");
  }
  const industry = request.industry === null ? "" : `/${encodeURIComponent(request.industry)}`;
  const search = query.toString();
  return `/pages/${request.locale}/rankings${industry}${search === "" ? "" : `?${search}`}`;
};

type StaticMessage = (
  inputs?: Record<string, never>,
  options?: { readonly locale?: "en" | "nl" },
) => string;

const industryMessages: ReadonlyMap<string, StaticMessage> = new Map([
  ["E-commerce", m.default_e_commerce_7400cf8a],
  ["News", m.default_news_fea08990],
  ["Tech", m.default_tech_50a8cc43],
  ["Education", m.default_education_20e09263],
  ["Government", m.default_government_987ba084],
  ["Finance", m.default_finance_f67539cf],
  ["Telecom", m.default_telecom_fddedf00],
  ["Travel", m.default_travel_5df0f6b7],
  ["Logistics", m.default_logistics_d902509e],
  ["Weather", m.default_weather_be646c35],
  ["Real Estate", m.default_real_estate_d6d8140d],
  ["Health", m.default_health_8a835145],
  ["Energy", m.default_energy_25d2afdf],
  ["Food", m.default_food_4a2f663b],
  ["Sports", m.default_sports_1a4ecb98],
  ["Jobs", m.default_jobs_12fe3acb],
  ["Culture", m.default_culture_f238a54b],
  ["Entertainment", m.default_entertainment_d249997b],
  ["Insurance", m.default_insurance_294d3015],
  ["Utilities", m.default_utilities_7dafdde5],
]);

const categoryMessages: ReadonlyMap<string, StaticMessage> = new Map([
  ["Access and discovery", m.scanner_access_and_discovery_d295a9ee],
  ["Readable content", m.scanner_readable_content_6d4d8afe],
  ["Interaction", m.scanner_interaction_26d58a69],
  ["Agent interfaces", m.scanner_agent_interfaces_dc97bf10],
  ["AI Content Discovery", m.default_ai_content_discovery_8382e3c2],
  ["AI Search Signals", m.default_ai_search_signals_0758cefe],
  ["Content & Semantics", m.default_content_semantics_d93b8f4b],
  ["Agent Protocols", m.default_agent_protocols_da5d0725],
  ["Security & Trust", m.default_security_trust_aa081401],
]);

/**
 * The view with its labels in the locale. The API Worker sends the English Gettext msgids of the
 * default and scanner domains; a msgid without a static message (such as a grade label `A-B`)
 * stays as it is. The industries keep the order of `all_industries/0`: by translated label.
 */
const labels = (
  locale: "en" | "nl",
): {
  readonly text: (msgid: string) => string;
  readonly categoryLabel: (label: string) => string;
} => {
  const options = { locale };
  const text = (msgid: string): string => industryMessages.get(msgid)?.({}, options) ?? msgid;
  return {
    text,
    categoryLabel: (label) => categoryMessages.get(label)?.({}, options) ?? text(label),
  };
};

/** The rows with the labels of their categories in the locale. */
const localizeRows = (rows: ReadonlyArray<Row>, locale: "en" | "nl"): ReadonlyArray<Row> => {
  const { text, categoryLabel } = labels(locale);
  return rows.map((row) => ({
    ...row,
    ...(typeof row.industry === "string" ? { industry: text(row.industry) } : {}),
    categories: row.categories.map((category) => ({
      ...category,
      label: categoryLabel(category.label),
    })),
  }));
};

/** The home view with the labels of its rows in the locale. */
export const localizeHomeView = (view: HomeView, locale: "en" | "nl"): HomeView => {
  const { categoryLabel } = labels(locale);
  return {
    ...view,
    categories: view.categories.map((category) => ({
      ...category,
      label: categoryLabel(category.label),
    })),
    rows: localizeRows(view.rows, locale),
  };
};

export const localizeView = (view: RankingsView, locale: "en" | "nl"): RankingsView => {
  const { text, categoryLabel } = labels(locale);
  return {
    ...view,
    industry:
      view.industry === null ? null : { ...view.industry, label: text(view.industry.label) },
    categories: view.categories.map((category) => ({
      ...category,
      label: categoryLabel(category.label),
    })),
    industries: view.industries
      .map((industry) => ({ ...industry, label: text(industry.label) }))
      .sort((left, right) => (left.label < right.label ? -1 : left.label > right.label ? 1 : 0)),
    rows: localizeRows(view.rows, locale),
  };
};
