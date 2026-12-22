/**
 * The MCP App scorecard resources.
 *
 * - Version 1 (`score-report.html`) is the port of
 *   `IsagentreadyWeb.Mcp.Scorecard`. It stays readable for a host that cached
 *   it, but no tool links it.
 * - Version 2 (`score-report-v2.html`, `packages/mcp-app/src/scorecard`) opens
 *   the MCP Apps bridge and renders report contract 4.0. The tools link it.
 */
import { scorecardHtml } from "@isagentready/mcp-app/views";

/** The fixed URI of version 1 of the scorecard. */
const SCORECARD_URI = "ui://isagentready/score-report.html";

/** The fixed URI of version 2. A host can cache a resource by its URI. */
const SCORECARD_V2_URI = "ui://isagentready/score-report-v2.html";

/** The media type of an MCP App view. */
export const VIEW_MIME_TYPE = "text/html;profile=mcp-app";

const HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
    <title>IsAgentReady score report</title>
    <style>
      :root { color-scheme: light dark; font-family: ui-sans-serif, system-ui, sans-serif; }
      body { margin: 0; padding: 1rem; background: Canvas; color: CanvasText; }
      main { display: grid; gap: 1rem; max-width: 48rem; margin: auto; }
      header { display: flex; gap: 1rem; align-items: baseline; flex-wrap: wrap; }
      h1, h2, p { margin: 0; }
      #score { font-size: 2.5rem; font-weight: 700; }
      section { border: 1px solid color-mix(in srgb, CanvasText 20%, transparent); border-radius: .75rem; padding: 1rem; }
      ol { margin: .75rem 0 0; padding-left: 1.25rem; }
      li + li { margin-top: .5rem; }
      .muted { opacity: .7; }
    </style>
  </head>
  <body>
    <main aria-live="polite">
      <header>
        <h1 id="domain">IsAgentReady report</h1>
        <p id="score">Waiting for report</p>
      </header>
      <p id="meta" class="muted">Run get_scan_results to render a canonical score report.</p>
      <section>
        <h2>Priority issues</h2>
        <ol id="issues"><li>No report data received.</li></ol>
      </section>
    </main>
    <script>
      (() => {
        const text = (id, value) => { document.getElementById(id).textContent = String(value ?? ""); };
        const render = (report) => {
          if (!report || !["1", "2", "3"].includes(report.schema_version)) return;
          text("domain", report.domain);
          const available = Number.isInteger(report.overall_score) && typeof report.letter_grade === "string";
          text(
            "score",
            available
              ? \`\${report.overall_score}/100 methodology grade \${report.letter_grade}\`
              : "Score unavailable"
          );
          text(
            "meta",
            \`Measured stable-core coverage | Methodology \${report.methodology_version} | \${report.scanned_at ?? "scan time unavailable"}\`
          );
          const list = document.getElementById("issues");
          list.replaceChildren();
          const issues = Array.isArray(report.issues) ? report.issues.slice(0, 8) : [];
          for (const issue of issues) {
            const item = document.createElement("li");
            item.textContent = \`\${issue.id}: \${issue.name} (\${issue.priority})\`;
            list.appendChild(item);
          }
          if (issues.length === 0) {
            const item = document.createElement("li");
            item.textContent = "No priority issues.";
            list.appendChild(item);
          }
        };
        window.addEventListener("message", (event) => {
          const message = event.data;
          if (!message || typeof message !== "object") return;
          const result = message.params?.structuredContent ?? message.structuredContent;
          render(result);
        });
      })();
    </script>
  </body>
</html>
`;

/** `resource/0`: the descriptor of version 1. */
const scorecardResource = {
  uri: SCORECARD_URI,
  name: "IsAgentReady score report",
  description: "Renders canonical IsAgentReady structured scan reports.",
  mimeType: VIEW_MIME_TYPE,
} as const;

/**
 * The resource metadata of version 2. It sets no `ui.csp`: the card loads
 * nothing from the network, so the default policy of the host is enough.
 */
const v2Meta = {
  ui: { prefersBorder: true },
  "openai/widgetDescription":
    "Shows the IsAgentReady grade, score, headline categories and first fixes of one website.",
} as const;

/** The descriptor of version 2. */
const scorecardV2Resource = {
  uri: SCORECARD_V2_URI,
  name: "IsAgentReady score report v2",
  description:
    "Renders IsAgentReady scan reports of contract 3.2 and 4.0 through the MCP Apps bridge.",
  mimeType: VIEW_MIME_TYPE,
  _meta: v2Meta,
} as const;

/** The scorecard resources of `resources/list`, the newest version first. */
export const scorecardResources = [scorecardV2Resource, scorecardResource] as const;

/** The URI that the scan report tools link. */
export const SCORECARD_TOOL_URI = SCORECARD_V2_URI;

/** The descriptor of a UI resource in `resources/list`. */
export interface UiResource {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
  readonly _meta?: Readonly<Record<string, unknown>>;
}

/** The content of a UI resource in `resources/read`. */
export interface UiContent {
  readonly uri: string;
  readonly mimeType: string;
  readonly text: string;
  readonly _meta?: Readonly<Record<string, unknown>>;
}

/**
 * `read/1`: the content of a scorecard URI, or `undefined` for another URI.
 * Version 2 links the full report on the site at `baseUrl`.
 */
export const readScorecard = (uri: string, baseUrl: string): UiContent | undefined => {
  if (uri === SCORECARD_URI) {
    return { uri: SCORECARD_URI, mimeType: VIEW_MIME_TYPE, text: HTML };
  }
  if (uri === SCORECARD_V2_URI) {
    return { uri, mimeType: VIEW_MIME_TYPE, text: scorecardHtml(baseUrl), _meta: v2Meta };
  }
  return undefined;
};
