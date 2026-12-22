/**
 * The HTML of each view for the Worker. `scripts/build.ts` writes
 * `views.json` from the source of the views. Git ignores that file.
 */
import { appCopy } from "./app/copy.ts";
import { CONFIG_SLOT, type ViewConfig } from "./config.ts";
import { cardCopy } from "./scorecard/copy.ts";
import views from "./views.json" with { type: "json" };

/** JSON that is safe inside a `<script>` element: no `<` can close the element. */
const scriptJson = (config: ViewConfig<string>): string =>
  JSON.stringify(config).replaceAll("<", "\\u003c");

/** Version 2 of the scorecard for the site at `baseUrl`, with the texts of each locale. */
export const scorecardHtml = (baseUrl: string): string =>
  views.scorecard.replace(CONFIG_SLOT, () =>
    scriptJson({ base: baseUrl, copy: { en: cardCopy("en"), nl: cardCopy("nl") } }),
  );

/** The app view for the site at `baseUrl`, with the texts of each locale. */
export const appHtml = (baseUrl: string): string =>
  views.app.replace(CONFIG_SLOT, () =>
    scriptJson({ base: baseUrl, copy: { en: appCopy("en"), nl: appCopy("nl") } }),
  );
