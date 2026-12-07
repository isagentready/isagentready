/**
 * The points and thresholds of the Security & Trust checkpoints, in one
 * place. The decision functions read them from here, so a methodology change
 * edits this table and not the decision code. The values are those of the
 * Elixir `SecurityChecker`.
 */
export const points = {
  https: { max: 10, invalidCertificate: 4 },
  hsts: { max: 20, withoutSubdomains: 16, shortMaxAge: 10, minMaxAge: 31_536_000n },
  csp: { max: 15, trivial: 5 },
  contentTypeOptions: { max: 5 },
  frameProtection: { max: 5 },
  cors: { max: 10 },
  referrerPolicy: { max: 10 },
  toolDefinitions: {
    max: 10,
    noSensitiveData: 4,
    consistentIntent: 2,
    safeScope: 1,
    trustAnnotations: 2,
    lifecycleSignal: 1,
    /** The applicable points without imperative tools: no annotations and no lifecycle. */
    declarativeMax: 7,
  },
  autoSubmit: { max: 10, riskyForm: 5 },
  oauthDiscovery: { max: 10, incomplete: 5 },
  protectedResource: { max: 10, incomplete: 5 },
  agentAuth: {
    max: 10,
    apiKeyWithoutScopes: 5,
    passAt: 9,
    pkce: 3,
    scopes: 2,
    protectedResource: 2,
    authDoc: 2,
    agentSafeGrants: 1,
  },
} as const;
