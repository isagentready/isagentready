/** The config that the Worker puts into the HTML of each view. */
import { isFields } from "./values.ts";

/** The place of the config in the built HTML. `views.ts` puts the JSON of the config there. */
export const CONFIG_SLOT = "__VIEW_CONFIG__";

export type Language = "en" | "nl";

export interface ViewConfig<Text extends string> {
  /** The origin of the site. A view links no other origin. */
  readonly base: string;
  readonly copy: Readonly<Record<Language, Readonly<Record<Text, string>>>>;
}

/** The Worker writes the config, so a check of its two parts is enough. */
const isConfig = <Text extends string>(value: unknown): value is ViewConfig<Text> =>
  isFields(value) && typeof value["base"] === "string" && isFields(value["copy"]);

/** The config of the page, or `null` when the Worker did not fill the slot. */
export const pageConfig = <Text extends string>(): ViewConfig<Text> | null => {
  const text = document.getElementById("view-config")?.textContent ?? "null";
  const config: unknown = JSON.parse(text);
  return isConfig<Text>(config) ? config : null;
};

/** The language of a locale. Each locale that is not Dutch gives English. */
export const languageOf = (locale: string | null): Language =>
  locale?.toLowerCase().startsWith("nl") === true ? "nl" : "en";
