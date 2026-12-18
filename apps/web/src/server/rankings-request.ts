/**
 * The request of one rankings view and its translation: the pure parts of
 * `rankings-page.ts`, without the bindings of the Worker, so a unit test can
 * reach them.
 */
import { translate } from "@isagentready/i18n/dynamic";
import { messageId } from "@isagentready/i18n/message-id";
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

/**
 * The view with its labels in the locale. The API Worker sends the English Gettext msgids of the
 * default domain; a msgid without a message (a grade label such as `A-B`) stays as it is. The
 * industries keep the order of `all_industries/0`: by translated label.
 */
const labels = (
  locale: "en" | "nl",
): {
  readonly text: (msgid: string) => string;
  readonly categoryLabel: (label: string) => string;
} => {
  const text = (msgid: string): string =>
    translate(messageId("default", msgid), {}, locale) ?? msgid;
  return {
    text,
    categoryLabel: (label) => translate(messageId("scanner", label), {}, locale) ?? text(label),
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
