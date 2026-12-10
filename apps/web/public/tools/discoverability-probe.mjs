#!/usr/bin/env node
// IsAgentReady discoverability probe runner.
//
// Runs the official discoverability probe set against an AI provider with
// your own API key, then sends the observations to your IsAgentReady
// monitoring site. IsAgentReady never sees your provider key.
//
// Requirements: Node.js 20 or later. No dependencies.
//
// Environment:
//   ISAGENTREADY_SITE_ID   Monitored site id.
//   ISAGENTREADY_TOKEN     Monitoring management bearer token.
//   PROVIDER               "anthropic" or "openai".
//   MODEL                  Model id at the provider. There is no default.
//   ANTHROPIC_API_KEY      Required when PROVIDER=anthropic.
//   OPENAI_API_KEY         Required when PROVIDER=openai.
//   LOCALE                 Optional observation locale. Default: the site locale.
//   ISAGENTREADY_BASE_URL  Optional. Default: https://isagentready.com
//
// Usage:
//   node discoverability-probe.mjs            Run the probes and send the results.
//   node discoverability-probe.mjs --dry-run  Run the probes and print the payload only.

import {randomUUID} from "node:crypto"
import {domainToASCII, pathToFileURL} from "node:url"

export const RUNNER_NAME = "isagentready-discoverability-probe"
export const RUNNER_VERSION = "1"
export const PROBE_SET_PATH = "/api/v1/discoverability/probe-set"
export const DEFAULT_BASE_URL = "https://isagentready.com"
export const PROVIDERS = ["anthropic", "openai"]

const MAX_SUMMARY_BYTES = 2_000
const MAX_URL_BYTES = 2_048
const MAX_ERROR_BYTES = 300
const MAX_TOKENS = 1_024
const REDACTED = "[redacted]"
const ANTHROPIC_VERSION = "2023-06-01"
const PROVIDER_TIMEOUT_MS = 120_000
const API_TIMEOUT_MS = 30_000

// Mirrors the server-side secret screen so a stray credential in an answer
// is redacted here instead of making the whole import fail.
const SECRET_KEYS = [
  "token",
  "access_token",
  "refresh_token",
  "session_token",
  "api_key",
  "secret",
  "password",
  "authorization",
  "cookie",
  "client_secret",
  "private_key",
  "credential",
  "credentials",
  "bearer",
]
const SECRET_VALUE =
  /(?:\bBearer\s+\S+|\bsk-[A-Za-z0-9_-]{8,}|\bgh[pousr]_[A-Za-z0-9]{8,}|\biar_mon_[A-Za-z0-9_-]+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/gi
const ASSIGNMENT = /([A-Za-z][A-Za-z0-9_-]{0,63})\s*[:=]\s*([^\s&#]+)/g
const URL_PATTERN = /https?:\/\/[^\s<>"'`()[\]{}|\\^]+/gi
const TRAILING_PUNCTUATION = /[.,;:!?*_~]+$/
const HOST_TOKEN =
  /[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}.\u3002\uFF0E\uFF61\u00B7\u0375\u05F3\u05F4\u30FB\u200C\u200D-]*[\p{L}\p{N}\p{M}])?/gu

/** Returns true when a key name looks like a credential field. */
export const isSecretKey = (key) => {
  const normalized = String(key)
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
  const collapsed = normalized.replaceAll("_", "")

  return SECRET_KEYS.some(
    (secret) => normalized === secret || collapsed === secret.replaceAll("_", ""),
  )
}

/** Replaces credential-like values and assignments with a marker. */
export const redactSecrets = (text) =>
  String(text)
    .replace(SECRET_VALUE, REDACTED)
    .replace(ASSIGNMENT, (match, key) => (isSecretKey(key) ? REDACTED : match))

/** Cuts a string to a maximum number of UTF-8 bytes without splitting a character. */
export const truncateBytes = (text, maxBytes) => {
  const encoder = new TextEncoder()
  if (encoder.encode(text).length <= maxBytes) return text

  let result = ""
  let used = 0
  for (const char of text) {
    const size = encoder.encode(char).length
    if (used + size > maxBytes) break
    result += char
    used += size
  }
  return result
}

/** Normalizes a host the same way the import does. */
export const normalizeHost = (host) =>
  String(host).trim().toLowerCase().replace(/[.\u3002\uFF0E\uFF61]+$/, "").replace(/^www\./, "")

const canonicalHost = (host) => {
  const trimmed = String(host).trim().replace(/[.\u3002\uFF0E\uFF61]+$/, "")
  if (trimmed === "") return ""
  const ascii = domainToASCII(trimmed)
  return normalizeHost(ascii === "" ? trimmed : ascii)
}

/** Builds the exact prompt for one probe and one site domain. */
export const buildPrompt = (probeSet, probe, domain) =>
  probeSet.site_prompt_template
    .replaceAll("{prompt}", probe.prompt)
    .replaceAll("{domain}", normalizeHost(domain))

const hasCredentialParameters = (url) => {
  const parts = [url.search.replace(/^\?/, ""), url.hash.replace(/^#/, "")]

  return parts.some((part) => {
    if (part === "") return false
    for (const [key, value] of new URLSearchParams(part)) {
      if (isSecretKey(key) || new RegExp(SECRET_VALUE.source, "i").test(value)) return true
    }
    return false
  })
}

/** Extracts unique, importable http(s) URLs in order of first appearance. */
export const extractUrls = (text) => {
  const seen = new Set()
  const urls = []

  for (const [raw] of String(text).matchAll(URL_PATTERN)) {
    const candidate = raw.replace(TRAILING_PUNCTUATION, "")
    let url
    try {
      url = new URL(candidate)
    } catch {
      continue
    }
    if (url.username !== "" || url.password !== "") continue
    if (hasCredentialParameters(url)) continue
    const value = url.toString()
    // The import screens every string, path included, so a URL that would be
    // redacted anywhere is dropped here instead of failing the whole batch.
    if (redactSecrets(value) !== value) continue
    if (new TextEncoder().encode(value).length > MAX_URL_BYTES) continue
    if (seen.has(value)) continue
    seen.add(value)
    urls.push(value)
  }

  return urls
}

const onSite = (url, domain, allowSubdomains) => {
  const host = canonicalHost(new URL(url).hostname)
  const site = canonicalHost(domain)
  if (site === "") return false
  return host === site || (allowSubdomains && host.endsWith(`.${site}`))
}

// Compares whole host-like tokens, so "notexample.com" and
// "example.com.evil.net" do not count as a mention of "example.com".
const mentionsDomain = (text, domain) => {
  const site = canonicalHost(domain)
  if (site === "") return false
  return Array.from(String(text).matchAll(HOST_TOKEN), ([token]) => canonicalHost(token)).includes(
    site,
  )
}

/** Classifies one provider answer for one probe. */
export const classifyAnswer = (probe, answer, domain) => {
  const urls = extractUrls(answer)
  const index = urls.findIndex((url) => onSite(url, domain, probe.allow_subdomains))

  if (index >= 0) {
    return {status: "found", position: index + 1, citation_url: urls[index], urls}
  }
  if (!probe.same_site_citation_required && mentionsDomain(answer, domain)) {
    return {status: "found", position: null, citation_url: null, urls}
  }
  return {status: "not_found", position: null, citation_url: null, urls}
}

const errorObservation = (probeKey, error, observedAt) => ({
  probe_key: probeKey,
  status: "error",
  position: null,
  citation_url: null,
  answer_summary: null,
  evidence_source: "provider_response",
  evidence: truncateBytes(redactSecrets(error), MAX_ERROR_BYTES),
  observed_at: observedAt,
})

const answerObservation = (probe, answer, domain, observedAt, maxEvidenceBytes) => {
  const text = String(answer).trim()

  if (text === "") {
    return {
      probe_key: probe.key,
      status: "ambiguous",
      position: null,
      citation_url: null,
      answer_summary: null,
      evidence_source: "provider_response",
      evidence: "The provider returned an empty answer.",
      observed_at: observedAt,
    }
  }

  const result = classifyAnswer(probe, text, domain)

  return {
    probe_key: probe.key,
    status: result.status,
    position: result.position,
    citation_url: result.citation_url,
    answer_summary: truncateBytes(redactSecrets(text), MAX_SUMMARY_BYTES),
    evidence_source: "provider_response",
    evidence:
      result.urls.length === 0
        ? null
        : truncateBytes(`URLs in answer:\n${result.urls.join("\n")}`, maxEvidenceBytes),
    observed_at: observedAt,
  }
}

/**
 * Builds the observation import payload. Pure: no network, clock or randomness.
 *
 * @param {object} input
 * @param {object} input.probeSet  Response of GET /api/v1/discoverability/probe-set.
 * @param {string} input.domain    Monitored site domain.
 * @param {string} input.provider  Provider id, for example "anthropic".
 * @param {string} input.model     Provider model id.
 * @param {string} input.locale    Observation locale, for example "en".
 * @param {string} input.requestId UUID that makes the import idempotent.
 * @param {Array<{probeKey: string, answer?: string, error?: string, observedAt: string}>} input.results
 */
export const buildObservationPayload = ({
  probeSet,
  domain,
  provider,
  model,
  locale,
  requestId,
  results,
}) => {
  const probes = new Map(probeSet.probes.map((probe) => [probe.key, probe]))
  const maxEvidenceBytes = probeSet.limits.max_evidence_bytes

  const observations = results.map((result) => {
    const probe = probes.get(result.probeKey)
    if (probe === undefined) throw new Error(`Unknown probe key: ${result.probeKey}`)

    return typeof result.error === "string"
      ? errorObservation(probe.key, result.error, result.observedAt)
      : answerObservation(probe, result.answer, domain, result.observedAt, maxEvidenceBytes)
  })

  return {
    request_id: requestId,
    schema_version: probeSet.schema_version,
    provider,
    model,
    locale,
    provenance: {
      runner: RUNNER_NAME,
      runner_version: RUNNER_VERSION,
      probe_set_version: probeSet.probe_set_version,
      probe_set_hash: probeSet.probe_set_hash,
      domain: normalizeHost(domain),
    },
    observations,
  }
}

/** Returns true when no probe produced an answer, so the run has nothing to import. */
export const allFailed = (payload) =>
  payload.observations.every((observation) => observation.status === "error")

/** Builds a one-line-per-probe summary for the terminal. */
export const summarize = (payload) =>
  [
    `Provider ${payload.provider}, model ${payload.model}, probe set ${payload.provenance.probe_set_version}`,
    ...payload.observations.map((observation) =>
      [
        `  ${observation.probe_key}: ${observation.status}`,
        observation.citation_url ? ` (${observation.citation_url})` : "",
      ].join(""),
    ),
  ].join("\n")

/** Reads and checks the runner configuration. Returns a Result object. */
export const readConfig = (env, argv) => {
  const provider = (env.PROVIDER ?? "").trim().toLowerCase()
  const keyName = provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY"
  const missing = ["ISAGENTREADY_SITE_ID", "ISAGENTREADY_TOKEN", "PROVIDER", "MODEL", keyName]
    .filter((name) => (env[name] ?? "").trim() === "")

  if (missing.length > 0) {
    return {ok: false, error: `Missing environment variables: ${missing.join(", ")}`}
  }
  if (!PROVIDERS.includes(provider)) {
    return {ok: false, error: `PROVIDER must be one of: ${PROVIDERS.join(", ")}`}
  }

  return {
    ok: true,
    data: {
      siteId: env.ISAGENTREADY_SITE_ID.trim(),
      token: env.ISAGENTREADY_TOKEN.trim(),
      provider,
      model: env.MODEL.trim(),
      apiKey: env[keyName].trim(),
      locale: (env.LOCALE ?? "").trim() || null,
      baseUrl: ((env.ISAGENTREADY_BASE_URL ?? "").trim() || DEFAULT_BASE_URL).replace(/\/+$/, ""),
      dryRun: argv.includes("--dry-run"),
    },
  }
}

const readJson = async (response, label) => {
  const body = await response.text()
  if (!response.ok) {
    throw new Error(`${label} failed with HTTP ${response.status}: ${truncateBytes(body, 300)}`)
  }
  return JSON.parse(body)
}

const askAnthropic = async ({apiKey, model}, prompt) => {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify({model, max_tokens: MAX_TOKENS, messages: [{role: "user", content: prompt}]}),
  })
  const body = await readJson(response, "Anthropic request")
  return (body.content ?? [])
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n")
}

const askOpenAI = async ({apiKey, model}, prompt) => {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    headers: {"content-type": "application/json", authorization: `Bearer ${apiKey}`},
    body: JSON.stringify({model, messages: [{role: "user", content: prompt}]}),
  })
  const body = await readJson(response, "OpenAI request")
  return body.choices?.[0]?.message?.content ?? ""
}

const isTimeout = (error) => error?.name === "TimeoutError" || error?.name === "AbortError"

const ask = async (config, prompt) => {
  try {
    return await (config.provider === "openai"
      ? askOpenAI(config, prompt)
      : askAnthropic(config, prompt))
  } catch (error) {
    if (!isTimeout(error)) throw error
    throw new Error(`Provider request timed out after ${PROVIDER_TIMEOUT_MS / 1_000} seconds`)
  }
}

const providerError = (error, apiKey) =>
  String(error?.message ?? error).replaceAll(apiKey, REDACTED)

const apiFetch = async (url, options = {}) => {
  try {
    return await fetch(url, {...options, signal: AbortSignal.timeout(API_TIMEOUT_MS)})
  } catch (error) {
    if (!isTimeout(error)) throw error
    throw new Error(`Request to ${new URL(url).origin} timed out after ${API_TIMEOUT_MS / 1_000} seconds`)
  }
}

const run = async (config) => {
  const probeSet = await readJson(await apiFetch(`${config.baseUrl}${PROBE_SET_PATH}`), "Probe set request")
  const site = await readJson(
    await apiFetch(`${config.baseUrl}/api/v1/monitoring/sites/${encodeURIComponent(config.siteId)}`, {
      headers: {authorization: `Bearer ${config.token}`},
    }),
    "Site request",
  )

  const results = []
  for (const probe of probeSet.probes) {
    const prompt = buildPrompt(probeSet, probe, site.domain)
    try {
      const answer = await ask(config, prompt)
      results.push({probeKey: probe.key, answer, observedAt: new Date().toISOString()})
    } catch (error) {
      results.push({
        probeKey: probe.key,
        error: providerError(error, config.apiKey),
        observedAt: new Date().toISOString(),
      })
    }
  }

  const payload = buildObservationPayload({
    probeSet,
    domain: site.domain,
    provider: config.provider,
    model: config.model,
    locale: config.locale ?? site.locale ?? "en",
    requestId: randomUUID(),
    results,
  })

  console.log(summarize(payload))

  if (config.dryRun) {
    console.log(JSON.stringify(payload, null, 2))
  }

  if (allFailed(payload)) {
    const [first] = payload.observations
    throw new Error(`Every probe failed, so nothing was sent. First error: ${first?.evidence ?? "no probes"}`)
  }

  if (config.dryRun) return

  const importPath = probeSet.import_path.replace("{site_id}", encodeURIComponent(config.siteId))
  const batch = await readJson(
    await apiFetch(`${config.baseUrl}${importPath}`, {
      method: "POST",
      headers: {"content-type": "application/json", authorization: `Bearer ${config.token}`},
      body: JSON.stringify(payload),
    }),
    "Import",
  )
  console.log(`Imported batch ${batch.id} with ${batch.observation_count} observation(s).`)
}

const main = async () => {
  const config = readConfig(process.env, process.argv.slice(2))
  if (!config.ok) {
    console.error(config.error)
    process.exitCode = 1
    return
  }

  try {
    await run(config.data)
  } catch (error) {
    console.error(providerError(error, config.data.apiKey).replaceAll(config.data.token, REDACTED))
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
