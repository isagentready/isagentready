/**
 * The fix and verify texts of the checkpoints that methodology `2027-01`
 * introduces. The source checkpoint of such a definition describes an older
 * rule, so its steps can miss a condition of the new checkpoint. A field
 * that is absent here comes from the source checkpoint.
 */
import type { Fix, RawDefinition, Reference, Verify } from "./loader.ts";

type TextsNl = RawDefinition["i18n"]["nl"];

export interface OwnTexts {
  readonly why?: string;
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

/** The own texts of a checkpoint of `2027-01`, by stable id. */
export const texts202701: ReadonlyMap<string, OwnTexts> = new Map([
  ["ia.agent-auth-metadata", agentAuthMetadata],
  ["ia.semantic-structure", semanticStructure],
  ["ia.ai-training-token", trainingToken],
]);
