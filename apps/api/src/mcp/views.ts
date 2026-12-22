/** The UI resources of the MCP endpoint: the scorecards and, with `MCP_APP_ENABLED`, the app view. */
import { APP_URI, appResource, readApp } from "./appView.ts";
import { type UiContent, type UiResource, readScorecard, scorecardResources } from "./scorecard.ts";

/** The UI resources of `resources/list` and of the discovery document. */
export const uiResources = (baseUrl: string, app: boolean): ReadonlyArray<UiResource> =>
  app ? [...scorecardResources, appResource(baseUrl)] : scorecardResources;

/** The content of a UI resource, or `undefined` for another URI. */
export const readUiResource = (uri: string, baseUrl: string, app: boolean): UiContent | undefined =>
  app && uri === APP_URI ? readApp(baseUrl) : readScorecard(uri, baseUrl);
