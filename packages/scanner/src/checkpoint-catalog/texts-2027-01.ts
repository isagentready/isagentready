/**
 * The own texts of checkpoints of methodology `2027-01`. The source definition
 * describes an older rule, so its steps can miss a condition of the version.
 * A field that is absent here comes from the source definition.
 */
import { scannerUserAgent } from "../identity.ts";
import type { Fix, RawDefinition, Reference, Verify } from "./loader.ts";

type TextsNl = RawDefinition["i18n"]["nl"];

export interface OwnTexts {
  readonly why?: string;
  readonly expected?: string;
  readonly references?: ReadonlyArray<Reference>;
  readonly fix?: Pick<Fix, "summary" | "steps">;
  readonly verify?: Verify;
  readonly nl?: Partial<Omit<TextsNl, "name">>;
}

const agentAuthMetadata: OwnTexts = {
  references: [
    {
      title: "RFC 9728: OAuth 2.0 Protected Resource Metadata",
      url: "https://www.rfc-editor.org/rfc/rfc9728",
      kind: "spec",
    },
    {
      title: "RFC 8414: OAuth 2.0 Authorization Server Metadata",
      url: "https://www.rfc-editor.org/rfc/rfc8414",
      kind: "spec",
    },
  ],
  fix: {
    summary:
      "Publish protected resource metadata for the origin of the site. Name an authorization server that publishes its own metadata, with PKCE S256 and scopes.",
    steps: [
      {
        order: 1,
        action:
          "Serve /.well-known/oauth-protected-resource (RFC 9728). The resource must be on the origin of the site.",
        code_example:
          '{\n  "resource": "https://example.com/api",\n  "authorization_servers": ["https://auth.example.com"],\n  "scopes_supported": ["read"]\n}',
        language: "json",
      },
      {
        order: 2,
        action:
          "Make the authorization server publish its metadata (RFC 8414 or OpenID Connect). The issuer must be equal to the URL in authorization_servers.",
        code_example:
          '{\n  "issuer": "https://auth.example.com",\n  "authorization_endpoint": "https://auth.example.com/oauth/authorize",\n  "token_endpoint": "https://auth.example.com/oauth/token",\n  "code_challenge_methods_supported": ["S256"],\n  "scopes_supported": ["read", "write"]\n}',
        language: "json",
      },
      {
        order: 3,
        action: "Return WWW-Authenticate with resource_metadata on 401 responses.",
        code_example: null,
        language: null,
      },
    ],
  },
  // The command prints the server URL and does not request it: the URL comes from
  // the site, and a value such as `-o/path` would be an option of curl.
  verify: {
    command: `curl -sf https://{domain}/.well-known/oauth-protected-resource | jq -e 'select(.resource | test("^https://{domain}(/|$)")) | first(.authorization_servers[] | select(startswith("https://")))'`,
    expect:
      "the URL of the authorization server. Then check that its metadata has the same issuer, an https token or authorization endpoint and S256. One of the two documents must have scopes_supported",
  },
  nl: {
    fix_summary:
      "Publiceer protected resource metadata voor de origin van de site. Noem een autorisatieserver die zijn eigen metadata publiceert, met PKCE S256 en scopes.",
    steps: [
      "Lever /.well-known/oauth-protected-resource (RFC 9728). De resource moet op de origin van de site staan.",
      "Laat de autorisatieserver zijn metadata publiceren (RFC 8414 of OpenID Connect). De issuer moet gelijk zijn aan de URL in authorization_servers.",
      "Geef WWW-Authenticate met resource_metadata terug op 401-responses.",
    ],
    verify_expect:
      "de URL van de autorisatieserver. Controleer daarna of de metadata ervan dezelfde issuer, een https token- of autorisatie-endpoint en S256 heeft. Een van de twee documenten moet scopes_supported hebben",
  },
};

const semanticStructure: OwnTexts = {
  fix: {
    summary:
      "Put the content and its main heading in one main element. Give each repeated landmark its own label.",
    steps: [
      {
        order: 1,
        action:
          "Replace layout div elements with semantic elements. Keep a heading with text inside main.",
        code_example:
          '<header>\n  <nav aria-label="Primary">...</nav>\n</header>\n<main>\n  <article>\n    <h1>Page title</h1>\n    <p>Text</p>\n  </article>\n</main>\n<footer>\n  <nav aria-label="Footer">...</nav>\n</footer>',
        language: "html",
      },
      {
        order: 2,
        action: "Use one main element per page.",
        code_example: null,
        language: null,
      },
      {
        order: 3,
        action:
          "Give each landmark that occurs more than one time a different aria-label, for example two nav elements.",
        code_example: null,
        language: null,
      },
    ],
  },
  nl: {
    fix_summary:
      "Zet de content en de hoofdkop in één main-element. Geef elke herhaalde landmark een eigen label.",
    steps: [
      "Vervang layout-div-elementen door semantische elementen. Houd een kop met tekst binnen main.",
      "Gebruik één main-element per pagina.",
      "Geef elke landmark die vaker voorkomt een ander aria-label, bijvoorbeeld twee nav-elementen.",
    ],
  },
};

const trainingToken: OwnTexts = {
  why: "The user agent __usage_ai-training states one AI training rule for all crawlers that support it. This check reports if robots.txt has a group for this token. It is policy information and does not change the score.",
  fix: {
    summary: "Add a robots.txt group for __usage_ai-training that matches your policy.",
    steps: [
      {
        order: 1,
        action:
          "Add a group for the user agent __usage_ai-training. Use Disallow to refuse AI training, or Allow to permit it.",
        code_example: "User-agent: __usage_ai-training\nDisallow: /",
        language: "text",
      },
      {
        order: 2,
        action:
          "Keep the groups for the training crawlers. The token has an effect only for a crawler that supports it.",
        code_example: null,
        language: null,
      },
    ],
  },
  verify: {
    command: `curl -sf https://{domain}/robots.txt | grep -iE '^[[:space:]]*user-agent[[:space:]]*:[[:space:]]*__usage_ai-training[[:space:]]*(#.*)?$'`,
    expect: "a User-agent line with __usage_ai-training",
  },
  nl: {
    why: "De user-agent __usage_ai-training geeft één AI-trainingsregel voor alle crawlers die hem ondersteunen. Deze check meldt of robots.txt een groep voor dit token heeft. Het is beleidsinformatie en verandert de score niet.",
    fix_summary: "Voeg een robots.txt-groep voor __usage_ai-training toe die past bij je beleid.",
    steps: [
      "Voeg een groep voor de user-agent __usage_ai-training toe. Gebruik Disallow om AI-training te weigeren, of Allow om die toe te staan.",
      "Houd de groepen voor de trainingscrawlers. Het token werkt alleen bij een crawler die het ondersteunt.",
    ],
    verify_expect: "een User-agent-regel met __usage_ai-training",
  },
};

const openApi: OwnTexts = {
  expected: "OpenAPI 3.x document with one or more operations at a well-known location",
  fix: {
    summary: "Publish an OpenAPI 3.x document with your operations at /openapi.json and link it.",
    steps: [
      {
        order: 1,
        action:
          "Generate an OpenAPI 3.1 document from the API code. Describe each operation. A document without operations gives partial credit.",
        code_example:
          '{\n  "openapi": "3.1.0",\n  "info": {"title": "Example API", "version": "1.0.0"},\n  "paths": {\n    "/api/search": {\n      "get": {\n        "operationId": "search",\n        "summary": "Search items",\n        "responses": {"200": {"description": "The items"}}\n      }\n    }\n  }\n}',
        language: "json",
      },
      {
        order: 2,
        action: "Serve it at /openapi.json or /.well-known/openapi with HTTP 200.",
        code_example: null,
        language: null,
      },
      {
        order: 3,
        action: "Link it from the API catalog and a service-desc Link header.",
        code_example: null,
        language: null,
      },
    ],
  },
  verify: {
    command: `curl -sf https://{domain}/openapi.json | jq -e '. as $d | (.openapi | startswith("3.")) and any(.paths[] | objects | (if has("$ref") then (."$ref" | ltrimstr("#/") | split("/")) as $p | $d | getpath($p) else . end) | objects | to_entries[]; (.key | test("^(get|put|post|delete|options|head|patch|trace)$")) and (.value | type == "object"))'`,
    expect: "exit code 0",
  },
  nl: {
    fix_summary:
      "Publiceer een OpenAPI 3.x-document met je operaties op /openapi.json en link het.",
    steps: [
      "Genereer een OpenAPI 3.1-document uit de API-code. Beschrijf elke operatie. Een document zonder operaties telt maar gedeeltelijk.",
      "Lever het op /openapi.json of /.well-known/openapi met HTTP 200.",
      "Link het vanuit de API-catalogus en een service-desc-Link-header.",
    ],
    verify_expect: "exitcode 0",
  },
};

const agentTaskAccess: OwnTexts = {
  expected:
    "A verified MCP server (4.20) that lists a tool with an action, on a site with an API, MCP, commerce or auth surface",
  fix: {
    summary: "Give agents an MCP server with a tool for the main task of your site.",
    steps: [
      {
        order: 1,
        action:
          "Serve a public MCP server that answers tools/list and server/discover, or the older initialize.",
        code_example: null,
        language: null,
      },
      {
        order: 2,
        action:
          "List a tool that does the task. Set readOnlyHint to true only for a tool that changes nothing. A server with only read-only tools gives partial credit.",
        code_example:
          '{\n  "name": "create_order",\n  "description": "Create an order for a product",\n  "inputSchema": {\n    "type": "object",\n    "properties": {"product_id": {"type": "string"}},\n    "required": ["product_id"]\n  },\n  "annotations": {"readOnlyHint": false}\n}',
        language: "json",
      },
      {
        order: 3,
        action:
          "Show the install command of your CLI in the docs, when you have one. A CLI without a verified MCP server gives partial credit.",
        code_example: null,
        language: null,
      },
    ],
  },
  nl: {
    fix_summary: "Geef agents een MCP-server met een tool voor de belangrijkste taak op je site.",
    steps: [
      "Lever een publieke MCP-server die antwoordt op tools/list en server/discover, of op het oudere initialize.",
      "Toon een tool die de taak uitvoert. Zet readOnlyHint alleen op true bij een tool die niets wijzigt. Een server met alleen read-only tools telt maar gedeeltelijk.",
      "Toon het installatiecommando van je CLI in de docs, als je er een hebt. Een CLI zonder geverifieerde MCP-server telt maar gedeeltelijk.",
    ],
  },
};

const botAccessibility: OwnTexts = {
  expected: "HTTP 2xx with the content of the home page, not a bot challenge",
  fix: {
    summary:
      "Let the scanner and legitimate bots read your public pages without a block or a challenge.",
    steps: [
      {
        order: 1,
        action:
          "Request the home page with the user agent of the scanner. Record the HTTP status and look at the page. A rule that allows only GPTBot does not admit the scanner.",
        code_example: `User-Agent: ${scannerUserAgent}`,
        language: "text",
      },
      {
        order: 2,
        action:
          "When the answer is a 401, a 403 or a challenge, let verified AI bots and the scanner read the public pages. Match the scanner on its user agent and its JA4 fingerprint together. Both are on https://isagentready.com/en/scanner-identity.",
        code_example: null,
        language: null,
      },
      {
        order: 3,
        action:
          "Change only the rule that blocks or challenges these bots. Keep the rate limits and the other WAF rules.",
        code_example: null,
        language: null,
      },
    ],
  },
  verify: {
    command: `curl -s -o /dev/null -D - -A '${scannerUserAgent}' https://{domain}/`,
    expect:
      "Status 200 without a cf-mitigated header. For a redirect, test the final address. curl does not have the JA4 fingerprint of the scanner, so only a new scan shows the effect of a rule for the scanner",
  },
  nl: {
    fix_summary:
      "Laat de scanner en legitieme bots je publieke pagina's lezen, zonder blokkade of challenge.",
    steps: [
      "Vraag de homepage op met de user-agent van de scanner. Noteer de HTTP-status en bekijk de pagina. Een regel die alleen GPTBot toestaat, laat de scanner niet toe.",
      "Laat bij een 401, een 403 of een challenge geverifieerde AI-bots en de scanner de publieke pagina's lezen. Herken de scanner aan de user-agent en de JA4-fingerprint samen. Beide staan op https://isagentready.com/nl/scanner-identity.",
      "Wijzig alleen de regel die deze bots blokkeert of een challenge geeft. Houd de rate limits en de andere WAF-regels.",
    ],
    verify_expect:
      "Status 200 zonder cf-mitigated-header. Test bij een redirect het uiteindelijke adres. curl heeft niet de JA4-fingerprint van de scanner, dus alleen een nieuwe scan toont het effect van een regel voor de scanner",
  },
};

/** The own texts of a checkpoint of `2027-01`, by stable id. */
export const texts202701: ReadonlyMap<string, OwnTexts> = new Map([
  ["ia.agent-auth-metadata", agentAuthMetadata],
  ["ia.semantic-structure", semanticStructure],
  ["ia.ai-training-token", trainingToken],
  ["ia.openapi", openApi],
  ["ia.agent-task-access", agentTaskAccess],
  ["ia.bot-accessibility", botAccessibility],
]);
