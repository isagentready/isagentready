/**
 * The resource of the app view: `packages/mcp-app/src/app`. The server has it
 * only when `MCP_APP_ENABLED` is on. A host can cache a resource by its URI,
 * so an incompatible version gets a new URI.
 */
import { appHtml } from "@isagentready/mcp-app/views";
import { type UiContent, type UiResource, VIEW_MIME_TYPE } from "./scorecard.ts";

export const APP_URI = "ui://isagentready/app-v1.html";

/**
 * The metadata of the resource. `resourceDomains` holds the site at `baseUrl`
 * for the favicons. The view gets its data through the host, so it has no
 * `connectDomains`. It fills the panel, so it asks for no border. `ui.domain`
 * is absent: its format depends on the host.
 */
const metaOf = (baseUrl: string) => ({
  ui: { prefersBorder: false, csp: { resourceDomains: [baseUrl] } },
  "openai/ui": { availableDisplayModes: ["fullscreen"] },
  "openai/widgetDescription":
    "Lets a person read the IsAgentReady reports of websites: the grade, the score, the headline categories and the first fixes.",
});

/** The descriptor of the app view in `resources/list`. */
export const appResource = (baseUrl: string): UiResource => ({
  uri: APP_URI,
  name: "IsAgentReady",
  description: "The IsAgentReady view for the sidebar and the conversation tab of a host.",
  mimeType: VIEW_MIME_TYPE,
  _meta: metaOf(baseUrl),
});

/** The content of the app view for the site at `baseUrl`. */
export const readApp = (baseUrl: string): UiContent => ({
  uri: APP_URI,
  mimeType: VIEW_MIME_TYPE,
  text: appHtml(baseUrl),
  _meta: metaOf(baseUrl),
});
