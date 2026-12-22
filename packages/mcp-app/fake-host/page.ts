/**
 * A page that acts as an MCP Apps host for one view. It has no network access
 * and needs no server: a test gives the HTML to a browser page, and
 * `scripts/fake-host.ts` writes it to a file with a toolbar.
 *
 * The iframe has the sandbox and the content security policy that a host uses
 * for a resource without `ui.csp`. The page applies the policy with a `meta`
 * element, because the iframe has no HTTP response.
 */
import { bundle } from "../scripts/views.ts";
import type { FakeHostPage, FakeHostSetup } from "./setup.ts";

export type { FakeHostSetup, HostProtocol, HostReply } from "./setup.ts";

/** The default policy of the MCP Apps specification (2026-01-26). */
const DEFAULT_POLICY =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'";

const withPolicy = (setup: FakeHostSetup): FakeHostSetup => ({
  ...setup,
  view: setup.view.replace(
    "<head>",
    () =>
      `<head><meta http-equiv="Content-Security-Policy" content="${DEFAULT_POLICY}"><script>${setup.before ?? ""}</script>`,
  ),
});

const pageHtml = (page: FakeHostPage): string => {
  const states = Object.fromEntries(
    Object.entries(page.states).map(([name, setup]) => [name, withPolicy(setup)]),
  );
  const data = JSON.stringify({ ...page, states }).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Fake MCP Apps host</title>
    <style>
      body { margin: 0; padding: 8px; background: #ffffff; }
      body[data-theme="dark"] { background: #212121; }
      iframe { display: block; width: 720px; height: 800px; margin-top: 8px; border: 0; }
    </style>
  </head>
  <body>
    <div id="toolbar"></div>
    <iframe title="View" sandbox="allow-scripts"></iframe>
    <script type="application/json" id="fake-host">${data}</script>
    <script>${bundle("fake-host/host.ts")}</script>
  </body>
</html>
`;
};

/** The page for one setup, without a toolbar. */
export const fakeHostPage = (setup: FakeHostSetup): string =>
  pageHtml({ states: { setup }, toolbar: false });

/** The page for a person: a toolbar selects the state, the theme and the width. */
export const fakeHostGallery = (states: Readonly<Record<string, FakeHostSetup>>): string =>
  pageHtml({ states, toolbar: true });
