/**
 * The data that a POST handler of a monitoring route gives to the render of
 * the same request (`next({ context })`). The loader reads it from the
 * server context. A GET has none. The POST handler decoded each value with
 * its schema; these guards check the shape again without Effect, so the
 * route stays out of the Effect code of the browser bundle.
 */
import type { ActionAnswer, LinkAnswer } from "@isagentready/monitoring-page/model";

/**
 * What the post of an e-mail link gives to its page: the answer of the API Worker, its limit, or
 * `unavailable` when it gave no usable answer. The link can still work after the last two.
 */
export type LinkOutcome = LinkAnswer | "rate_limited" | "unavailable";

const contextValue = (options: object, key: string): unknown => {
  const server = "serverContext" in options ? options.serverContext : undefined;
  return typeof server === "object" && server !== null ? Reflect.get(server, key) : undefined;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const ACTION_KEYS = ["session", "form", "notice", "redirect"] as const;
const LINK_TAGS = new Set<string>(["Opened", "Verified", "Recovered", "Invalid"]);

const isActionAnswer = (value: unknown): value is ActionAnswer =>
  isObject(value) && ACTION_KEYS.every((key) => key in value);

const isLinkAnswer = (value: unknown): value is LinkAnswer => {
  if (!isObject(value)) {
    return false;
  }
  const tag = value["_tag"];
  return typeof tag === "string" && LINK_TAGS.has(tag);
};

/** The answer of a form post that renders the page again, or `null`. */
export const postedAnswer = (options: object): ActionAnswer | null => {
  const value = contextValue(options, "monitoringPosted");
  return isActionAnswer(value) ? value : null;
};

/** The answer of a link post that renders the page, or `null`. */
export const postedLink = (options: object): LinkOutcome | null => {
  const value = contextValue(options, "monitoringLink");
  return value === "rate_limited" || value === "unavailable" || isLinkAnswer(value) ? value : null;
};

/** The state of a legacy post, or `null`. */
export const postedLegacy = (options: object): "accepted" | "invalid_email" | "missing" | null => {
  const value = contextValue(options, "monitoringLegacy");
  return value === "accepted" || value === "invalid_email" || value === "missing" ? value : null;
};

const isFlagEnabled = (value: unknown): boolean => value === "1" || value === 1;

/** Validates monitoring search flags, accepting both string and parsed numeric `1`. */
export const validateMonitoringSearch = (
  search: Record<string, unknown>,
): { readonly new?: string; readonly recovery?: string } => ({
  ...(isFlagEnabled(search["new"]) ? { new: "1" } : {}),
  ...(isFlagEnabled(search["recovery"]) ? { recovery: "1" } : {}),
});

/** Picks the document title key for a monitoring site route. */
export const siteTitleKeyOf = (loaderData: object | undefined): string => {
  if (loaderData === undefined) {
    return "monitoring_setup_title";
  }
  const view = Reflect.get(loaderData, "view");
  if (!isObject(view) || view["_tag"] !== "Site") {
    return "monitoring_setup_title";
  }
  const site = view["site"];
  return view["hasPolicy"] === true && isObject(site) && site["schedule"] !== null
    ? "dashboard_title"
    : "monitoring_setup_title";
};
