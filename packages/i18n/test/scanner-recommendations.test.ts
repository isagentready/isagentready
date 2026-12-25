import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { parseCatalog } from "../scripts/catalog.ts";

const catalogPath = path.join(import.meta.dirname, "../catalog/scanner.json");
const parsed = parseCatalog(JSON.parse(readFileSync(catalogPath, "utf8")));
const messages = typeof parsed === "string" ? [] : parsed.messages;
const byMsgid = new Map(messages.map((message) => [message.msgid, message]));

const v020Schema = "https://schemas.agentskills.io/discovery/0.2.0/schema.json";

/**
 * Recommendation texts emitted by `packages/scanner` that must resolve to a
 * Dutch translation in `catalog/scanner.json`.
 */
const scannerRecommendations: ReadonlyArray<string> = [
  "Use sequential heading levels without downward skips (h1 -> h2 -> h3, not h1 -> h3), and give every heading meaningful text. Multiple meaningful h1 elements can represent independent sections. See https://developer.mozilla.org/en-US/docs/Web/HTML/Element/Heading_Elements for heading element documentation.",
  "Use a meaningful <main> region with a clear heading structure. Add other semantic regions only when they describe actual page content. See https://developer.mozilla.org/en-US/docs/Glossary/Semantics#semantics_in_html for semantic HTML documentation.",
  'Associate labels with all form inputs using <label for="id">, wrapping <label> elements, or aria-label/aria-labelledby attributes. AI agents rely on label associations to understand form field purposes. See https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions.html for WCAG guidelines.',
  'Add autocomplete attributes to form inputs so AI agents and browsers understand the expected data type. Use standard values like "email", "name", "tel", "street-address". See https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#autofill for the full list.',
  'Avoid positive tabindex values (use tabindex="0" or "-1" instead), use native interactive elements (<button>, <a>) instead of divs with onclick handlers, and add proper ARIA roles to custom interactive widgets. See https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html for WCAG focus order guidelines.',
  "Ensure all buttons have accessible names via text content, aria-label, aria-labelledby, or value attribute. AI agents cannot invoke unnamed buttons. See https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html for WCAG guidelines.",
  'Remove aria-hidden="true" from the <body> element immediately. This makes your entire page invisible to AI agents and assistive technology. See https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Attributes/aria-hidden for documentation.',
  'Ensure no focusable elements (links, buttons, inputs) are inside aria-hidden="true" containers. AI agents encounter these as invisible-yet-focusable controls, causing navigation confusion. Remove the focusable elements, remove the aria-hidden attribute, or add the inert attribute to the container. See https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Attributes/aria-hidden for documentation.',
  'Expose dynamic widget state with aria-expanded, aria-selected, aria-checked, aria-current, aria-pressed, aria-controls, and aria-live or role="status" for async updates.',
  "Write a unique, descriptive <title> that clearly identifies the page content (10-70 characters). AI agents use the title as the primary label when citing your page. See https://developer.mozilla.org/en-US/docs/Web/HTML/Element/title for documentation.",
  "Add a valid %{types} JSON-LD entity that describes this page's primary content.",
  "Return structured JSON error responses for every API path, including unknown ones: HTTP 404 with an application/problem+json (RFC 9457) or application/json body carrying type, title, status and detail. Agents cannot parse HTML error pages.",
  "Return standards-valid RateLimit-Policy and RateLimit fields on responses where quota guidance is useful, such as near exhaustion. Use Retry-After on 429 responses and optionally retain legacy fields for older clients.",
  "Publish developer documentation at a conventional path (/developers or /docs) covering authentication, endpoints, rate limits and example requests, and link it from the home page navigation or footer.",
  "Publish a SEP-1649 style server card with serverInfo.name/version, transport.type, transport.endpoint, capabilities, auth metadata, and a short description or usage instructions.",
  "Add stable operationId values, concise descriptions, typed request/response schemas, and reusable typed error models so agents can call the API without guessing.",
  `Add top-level "$schema": "${v020Schema}" so the index is recognized as v0.2.0.`,
  `Migrate to v0.2.0: add "$schema": "${v020Schema}", rename "sha256" to "digest" (prefix value with "sha256:"), and use type "skill-md" or "archive".`,
  "Use a unique 1 to 128 character WebMCP toolname, add a descriptive tooldescription, give every field a name and label, and add toolparamdescription to inputs.",
  "Use an RFC 9651 dictionary with exact train-ai or search labels and y or n token values.",
  "Keep the TXT fallback and add a direct SVCB record under the _agents namespace for a service you expose. The current check awards full credit for SVCB presence; it does not validate its parameters or endpoint.",
  "Add a valid dateModified property or article:modified_time value.",
  "Publish a valid ISO 8601 dateModified or datePublished value for this editorial page.",
  "Remove sensitive data, align names with descriptions, add explicit readOnlyHint and untrustedContentHint values to imperative tools, use an AbortSignal for registration lifecycle, and keep tool exposure on trustworthy origins.",
  "This checker could not complete. Try scanning again later.",
  'Check that robots.txt allows the pages that AI agents need. The rule "%{example_rule}" blocks %{example_path}.',
  "Check that robots.txt allows the pages that AI agents need.",
  "Make each response for the homepage, redirects included, smaller than %{limit} bytes. Move large inline data, styles and scripts to separate files.",
  "Make each response for this page, redirects included, smaller than %{limit} bytes. Move large inline data, styles and scripts to separate files.",
  "Make this page answer after at most a few redirects, without a loop.",
  "Redirect HTTPS requests to an HTTPS URL.",
  "Make the homepage answer after at most a few redirects, without a loop.",
  "Check the TLS certificate (valid, not expired, complete chain) and the TLS configuration of the server.",
  "Check that the server sends the complete page, and that the server, CDN or firewall does not close connections from automated clients.",
  "Send a valid Content-Length. The scanner asks for a body without compression (Accept-Encoding: identity), so send the body without a content encoding.",
  "Make robots.txt smaller than 500 KiB. RFC 9309 lets a crawler ignore the rest of a larger file.",
  "Serve /robots.txt over HTTPS without a redirect to HTTP.",
  "Serve /robots.txt directly, without a redirect loop.",
  "Check the TLS certificate (valid, not expired, complete chain) of the host that serves /robots.txt.",
  "Check that the server, CDN or firewall does not close connections from automated clients for /robots.txt.",
  "Serve /robots.txt with a valid Content-Length and without a content encoding. The scanner asks for a body without compression (Accept-Encoding: identity).",
  "Answer a path that does not exist with HTTP 404 or 410, not with a redirect to a page that returns HTTP 200. Check it with `curl -sL -D - -o /dev/null https://yourdomain.com/some-missing-path`: the last status line must read 404 or 410.",
  "Check that /robots.txt answers from the public internet and that a redirect has a valid Location, then scan again.",
  "Serve sitemap XML without a DOCTYPE at the sitemap URL. When no sitemap exists at this URL, answer with HTTP 404.",
  "The sitemap protocol allows 50,000 URLs in one file, but this scanner reads at most 1,000. To pass this check, use a sitemap index with sitemaps of at most 1,000 URLs.",
  "The sitemap protocol allows 50 MB for one file, but this scanner reads at most 1,000,000 bytes. To pass this check, use a sitemap index with smaller sitemaps.",
  "Divide the sitemap into files of at most 50,000 URLs, and list the files in a sitemap index.",
  "Use a sitemap index with smaller sitemaps.",
  "Check the file with an XML validator. For a .gz file, check that it is a complete gzip file with XML in it.",
  "Check the first two sitemaps of this origin in the index: at most 50,000 entries, valid XML, URLs on this origin, valid lastmod values, and pages that answer with HTTP 2xx.",
  "Check the file with an XML validator. For a .gz file, also publish the sitemap as plain XML.",
  "Add page URLs to a sitemap, or sitemap URLs to a sitemap index.",
  "Use urlset or sitemapindex as the root element of the sitemap.",
  "List valid full URLs with the same scheme, host and port as the sitemap, for example the www host in both.",
  "Use a W3C date for each lastmod, for example 2027-01-15.",
  "Check that the pages in the sitemap answer automated clients with HTTP 2xx. Remove a URL only when the page does not exist or redirects to another origin.",
  "Check the first two sitemaps of this origin in the index: at most 1,000 entries and 1,000,000 bytes, plain XML, URLs on this origin, valid lastmod values, and pages that answer with HTTP 2xx.",
  "List only sitemaps, not another sitemap index, in the sitemap index.",
  "Check that the sitemap answers from the public internet, then scan again.",
  'Add an element with role="status" or aria-live="polite" to the server HTML. Put messages in it that appear without a page load, such as search results, cart updates and form results.',
  "Answer an unknown method with the JSON-RPC error code -32601 and without a result. The stateless protocol uses HTTP 404 for this answer, and the legacy handshake uses HTTP 200.",
  "Answer each valid JSON-RPC request with HTTP 200 and a JSON-RPC response in the body. For an unknown method, the stateless protocol uses HTTP 404 with the JSON-RPC error code -32601.",
  "Answer each valid JSON-RPC request with HTTP 200 and a JSON-RPC response in the body.",
  "Answer JSON-RPC requests at the MCP endpoint with a JSON-RPC response and the content type application/json. Check that the published URL is the MCP endpoint and not a web page.",
  "Answer POST requests at the published MCP endpoint without a redirect. When the endpoint moved, publish its new URL in the server card.",
  'Give each custom widget, such as a tab, a menu or a switch, the state attribute that fits it: aria-expanded, aria-selected, aria-checked, aria-current or aria-pressed. Native details, summary and dialog elements expose their own state. Add an element with role="status" or aria-live="polite" to the server HTML. Put messages in it that appear without a page load, such as search results, cart updates and form results.',
  "Give each custom widget, such as a tab, a menu or a switch, the state attribute that fits it: aria-expanded, aria-selected, aria-checked, aria-current or aria-pressed. Native details, summary and dialog elements expose their own state.",
  "Let agents complete the handshake and list the tools without credentials, and check that a firewall does not block automated clients. If the server must stay private, answer with HTTP 401 and a WWW-Authenticate header that links to the protected resource metadata (RFC 9728).",
  "Make sure that the about, contact and privacy pages answer automated clients with HTTP 200 on the same origin. Check the firewall or CDN, the TLS certificate, the redirects and the page size.",
  "Make sure that the MCP endpoint answers POST requests from the public internet over HTTPS. Check the DNS name, the TLS certificate, and whether a firewall or CDN closes connections from automated clients.",
  "Make the responses of the MCP endpoint smaller, for example with fewer tools or shorter descriptions.",
  "Publish about, contact and privacy pages with at least 500 characters of content each, and link them from the home page. For a page without a usable response, check the firewall or CDN, the TLS certificate, the redirects and the page size.",
  "Publish the public HTTPS URL of the MCP endpoint in the server card, without credentials in the URL.",
  "Return at most 100 resources. Give each resource a uri, a name and a description. In the stateless protocol, the list also needs resultType complete, a ttlMs of 0 or more, and a cacheScope of public or private.",
  "Return at most 100 tools. Give each tool a name, a description and an inputSchema of type object, and use true or false for readOnlyHint. In the stateless protocol, the list also needs resultType complete, a ttlMs of 0 or more, and a cacheScope of public or private.",
  "Send the responses of the MCP endpoint with a valid Content-Length and without a content encoding.",
  'Add the "name" property to your %{types} schema.',
  'Add the "url" property to your %{types} schema.',
  "Give agents a direct task path: serve a public MCP server that answers tools/list and lists a tool with an action. A CLI without a verified MCP server gives partial credit.",
];

describe("scanner recommendation translations", () => {
  it("provides a Dutch translation for every scanner recommendation text", () => {
    const missing = scannerRecommendations.filter((msgid) => {
      const nl = byMsgid.get(msgid)?.translations.nl?.[0];
      return nl === undefined || nl.trim() === "" || nl === msgid;
    });
    expect(missing).toEqual([]);
  });
});
