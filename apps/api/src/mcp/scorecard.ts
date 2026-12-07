/**
 * The MCP App scorecard resource. Port of `IsagentreadyWeb.Mcp.Scorecard`:
 * one fixed HTML document without dependencies that renders a structured
 * scan report sent by the host.
 */

/** The fixed URI of the scorecard. */
export const SCORECARD_URI = "ui://isagentready/score-report.html";

const MIME_TYPE = "text/html;profile=mcp-app";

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

/** `resource/0`: the resource descriptor. */
export const scorecardResource = {
  uri: SCORECARD_URI,
  name: "IsAgentReady score report",
  description: "Renders canonical IsAgentReady structured scan reports.",
  mimeType: MIME_TYPE,
} as const;

/** `read/1`: the content of the fixed URI, or `undefined` for another URI. */
export const readScorecard = (
  uri: string,
): { readonly uri: string; readonly mimeType: string; readonly text: string } | undefined =>
  uri === SCORECARD_URI ? { uri: SCORECARD_URI, mimeType: MIME_TYPE, text: HTML } : undefined;
