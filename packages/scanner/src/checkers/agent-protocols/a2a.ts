/** Port of `AgentProtocols.A2A`: 4.3 A2A Agent Card (25 points). */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { Checkpoint, CheckpointReference } from "../../checkpoint.ts";
import { Fetcher } from "../../fetcher.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { parseUri } from "../../uri.ts";
import type { A2AModule, JsonObject, Probe } from "./module.ts";
import { atEndpoint, isNonEmptyString, jsonField } from "./support.ts";

const agentCardPaths: ReadonlyArray<string> = [
  "/.well-known/agent-card.json",
  "/.well-known/agent.json",
];
const requiredFields: ReadonlyArray<string> = [
  "name",
  "description",
  "version",
  "capabilities",
  "supportedInterfaces",
];
const protocolBindings: ReadonlyArray<JsonValue> = ["JSONRPC", "GRPC", "HTTP+JSON"];
const requiredFieldsText = Arr.join(requiredFields, ", ");

const a2aWhy =
  "The Agent2Agent (A2A) protocol enables autonomous agent-to-agent communication. An Agent Card at /.well-known/agent-card.json advertises the agent's capabilities and supported A2A interfaces.";

const a2aReferences: ReadonlyArray<CheckpointReference> = [
  { title: "A2A 1.0 specification", url: "https://a2a-protocol.org/latest/specification/" },
];

const a2aExample = (domain: string): string =>
  `{\n  "name": "My Agent",\n  "description": "An AI assistant for customer support",\n  "version": "1.0.0",\n  "capabilities": {\n    "streaming": true,\n    "pushNotifications": false\n  },\n  "supportedInterfaces": [\n    {\n      "url": "https://${domain}/api/v1",\n      "protocolBinding": "HTTP+JSON",\n      "protocolVersion": "1.0"\n    }\n  ],\n  "defaultInputModes": ["application/json"],\n  "defaultOutputModes": ["application/json"],\n  "skills": [\n    {"id": "support", "name": "Customer Support", "description": "Answer customer questions", "tags": ["support"]}\n  ]\n}`;

type CardLookup =
  | { readonly _tag: "Found"; readonly json: JsonObject; readonly endpoint: string }
  | { readonly _tag: "InvalidJson"; readonly endpoint: string }
  | { readonly _tag: "NotFound" };

/**
 * `fetch_first_a2a_card/2`. A nonempty object stops the search. Otherwise
 * the result of the last path counts: invalid JSON there gives
 * `{:invalid_json, endpoint}`, a fetch error gives `:not_found`.
 */
const fetchFirstCard = (baseUrl: string): Probe<CardLookup> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    let lookup: CardLookup = { _tag: "NotFound" };
    for (const path of agentCardPaths) {
      const endpoint = baseUrl + path;
      const result = yield* Effect.result(fetcher.fetchJson(endpoint));
      if (Result.isFailure(result)) {
        lookup = { _tag: "NotFound" };
      } else if (isJsonObject(result.success) && !Rec.isEmptyRecord(result.success)) {
        return { _tag: "Found", json: result.success, endpoint };
      } else {
        lookup = { _tag: "InvalidJson", endpoint };
      }
    }
    return lookup;
  });

const isProductionHttpsUrl = (url: JsonValue | undefined): boolean => {
  if (typeof url !== "string") {
    return false;
  }
  const uri = parseUri(url);
  const host = uri.host;
  return (
    uri.scheme === "https" &&
    host !== undefined &&
    host !== "" &&
    !Arr.contains(["localhost", "127.0.0.1", "::1"], host) &&
    !Str.endsWith(host, ".local")
  );
};

const isValidInterface = (value: JsonValue): boolean =>
  isJsonObject(value) &&
  isProductionHttpsUrl(jsonField(value, "url")) &&
  Arr.contains(protocolBindings, jsonField(value, "protocolBinding") ?? null) &&
  isNonEmptyString(jsonField(value, "protocolVersion"));

const isValidField = (field: string, value: JsonValue | undefined): boolean => {
  switch (field) {
    case "capabilities":
      return isJsonObject(value) && !Rec.isEmptyRecord(value);
    case "supportedInterfaces":
      return isJsonArray(value) && Arr.some(value, isValidInterface);
    default:
      return isNonEmptyString(value);
  }
};

const isLegacyCard = (json: JsonObject): boolean => {
  const protocolVersion = jsonField(json, "protocolVersion");
  return (
    isProductionHttpsUrl(jsonField(json, "url")) &&
    isNonEmptyString(protocolVersion) &&
    Str.startsWith(protocolVersion, "0.3") &&
    isNonEmptyString(jsonField(json, "preferredTransport"))
  );
};

const buildCheckpoint = (json: JsonObject, endpoint: string, domain: string): Checkpoint => {
  const present = Arr.filter(requiredFields, (field) =>
    isValidField(field, jsonField(json, field)),
  );
  const missing = Arr.filter(requiredFields, (field) => !Arr.contains(present, field));
  if (present.length === requiredFields.length) {
    return {
      id: "4.3",
      name: "A2A Agent Card",
      status: "pass",
      score: 25,
      max_score: 25,
      details:
        "Found valid A2A 1.0 Agent Card at %{url} with all required fields: %{required_fields}.",
      details_bindings: {
        url: endpoint,
        required_fields: requiredFieldsText,
        surface_evidence: ["api"],
      },
      recommendation: null,
      why: a2aWhy,
      code_example: null,
      references: a2aReferences,
    };
  }
  if (isLegacyCard(json)) {
    return atEndpoint(
      {
        id: "4.3",
        name: "A2A Agent Card",
        status: "partial",
        score: 15,
        max_score: 25,
        reason_code: "agent_card_legacy_version",
        details:
          "Legacy A2A 0.3 Agent Card found at %{url}. Its top-level url, protocolVersion, and preferredTransport fields do not satisfy A2A 1.0 interface requirements.",
        recommendation:
          "Move transport details into a complete supportedInterfaces entry with an HTTPS url, supported protocolBinding, and protocolVersion.",
        why: a2aWhy,
        code_example: a2aExample(domain),
        references: a2aReferences,
      },
      endpoint,
    );
  }
  if (present.length >= 2) {
    return {
      id: "4.3",
      name: "A2A Agent Card",
      status: "partial",
      score: 15,
      max_score: 25,
      reason_code: "agent_card_missing_fields",
      observed: { url: endpoint, missing_fields: missing, present_fields: present },
      details:
        "A2A Agent Card found at %{url} but missing fields: %{missing_fields}. Present: %{present_fields}.",
      details_bindings: {
        url: endpoint,
        missing_fields: Arr.join(missing, ", "),
        present_fields: Arr.join(present, ", "),
      },
      recommendation:
        "Add the missing fields (%{missing_fields}) to your Agent Card to comply with the A2A specification.",
      recommendation_bindings: { missing_fields: Arr.join(missing, ", ") },
      why: a2aWhy,
      code_example: a2aExample(domain),
      references: a2aReferences,
    };
  }
  return {
    id: "4.3",
    name: "A2A Agent Card",
    status: "fail",
    score: 0,
    max_score: 25,
    reason_code: "agent_card_incomplete",
    observed: {
      url: endpoint,
      present_count: present.length,
      total_required: requiredFields.length,
    },
    details:
      "A2A Agent Card found at %{url} but has only %{present_count} of %{total_required} required fields.",
    details_bindings: {
      url: endpoint,
      present_count: String(present.length),
      total_required: String(requiredFields.length),
    },
    recommendation:
      "Create a complete A2A Agent Card at /.well-known/agent-card.json with required fields: %{required_fields}.",
    recommendation_bindings: { required_fields: requiredFieldsText },
    why: a2aWhy,
    code_example: a2aExample(domain),
    references: a2aReferences,
  };
};

const lookupCheckpoint = (lookup: CardLookup, domain: string): Checkpoint => {
  switch (lookup._tag) {
    case "Found":
      return buildCheckpoint(lookup.json, lookup.endpoint, domain);
    case "InvalidJson":
      return {
        id: "4.3",
        name: "A2A Agent Card",
        status: "fail",
        score: 0,
        max_score: 25,
        reason_code: "agent_card_invalid_json",
        observed: { url: lookup.endpoint },
        details: "%{url} returned invalid JSON (not a JSON object).",
        details_bindings: { url: lookup.endpoint },
        recommendation:
          "Ensure /.well-known/agent-card.json returns a valid JSON object with fields: %{required_fields}.",
        recommendation_bindings: { required_fields: requiredFieldsText },
        why: a2aWhy,
        code_example: a2aExample(domain),
        references: a2aReferences,
      };
    case "NotFound":
      return {
        id: "4.3",
        name: "A2A Agent Card",
        status: "fail",
        score: 0,
        max_score: 25,
        reason_code: "agent_card_missing",
        observed: { paths: ["/.well-known/agent-card.json", "/.well-known/agent.json"] },
        details:
          "No A2A Agent Card found at /.well-known/agent-card.json or /.well-known/agent.json.",
        recommendation:
          "Create an A2A Agent Card at /.well-known/agent-card.json with required fields: %{required_fields}.",
        recommendation_bindings: { required_fields: requiredFieldsText },
        why: a2aWhy,
        code_example: a2aExample(domain),
        references: a2aReferences,
      };
  }
};

/**
 * `check/3`: 4.3 and the Agent Card, so 4.16 (AP2) can read its
 * capabilities. The card is `null` unless a nonempty object was found.
 */
export const a2aModule: A2AModule = {
  check: (baseUrl, domain) =>
    Effect.map(fetchFirstCard(baseUrl), (lookup) => ({
      checkpoint: lookupCheckpoint(lookup, domain),
      json: lookup._tag === "Found" ? lookup.json : null,
    })),
};
