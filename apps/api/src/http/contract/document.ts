/**
 * The public contract document (`/openapi.json`), built from `IsAgentReadyApi`.
 */
import * as OpenApi from "effect/http-api/OpenApi";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import { IsAgentReadyApi } from "../Api.ts";
import { PageScanGroup } from "../groups/PageScanApi.ts";
import { fromApiOptions, toOpenApi30 } from "./openApi.ts";

const description = `JSON API for scanning websites for AI agent readiness. Returns scores, letter grades, and actionable recommendations. New scans use methodology ${currentMethodologyVersion}: 4 weighted headline categories behind an access gate (report contract 4.0 at \`/api/v2/scans/{domain}/report\`). The v1 report keeps the 5 evidence categories of contract 3.2.

## Versioning and deprecation policy

The API is versioned in the URL path (\`/api/v1\`, \`/api/v2\`). Within a version, changes are additive: new fields and endpoints may appear, existing fields keep their type and meaning. Breaking changes ship as a new path version. When an endpoint or version is scheduled for removal it first returns \`Deprecation: true\` and \`Sunset: <HTTP-date>\` headers (RFC 9745 and RFC 8594) for at least 90 days, and the change is announced in the developer hub at https://isagentready.com/en/developers. Completed reports keep the methodology version they were scored with.

## Rate limits

Every response carries \`RateLimit-Policy\`, \`RateLimit\`, \`RateLimit-Limit\`, \`RateLimit-Remaining\` and \`RateLimit-Reset\` headers. Limited requests receive HTTP 429 with \`Retry-After\` and a problem-details body.

## Errors

Errors are RFC 9457 problem details (\`application/json\` with \`type\`, \`title\`, \`status\`, \`detail\`, \`instance\`). Unknown paths under \`/api\` return a 404 problem, never HTML.`;

const bearerAuth = {
  type: "http",
  scheme: "bearer",
  bearerFormat: "iar_mon_<43-base64url-chars>",
  "x-token-pattern": "^iar_mon_[A-Za-z0-9_-]{43}$",
};

/**
 * The contract document in OpenAPI 3.0.3. `pageScans` adds the page scan
 * endpoints. Without it, the document does not name them.
 */
export const contractDocument = (pageScans: boolean): Record<string, unknown> => {
  const document = toOpenApi30(
    pageScans
      ? OpenApi.fromApi(IsAgentReadyApi.add(PageScanGroup), fromApiOptions)
      : OpenApi.fromApi(IsAgentReadyApi, fromApiOptions),
  );
  const components = document["components"];
  return {
    ...document,
    info: {
      title: "IsAgentReady API",
      description,
      version: "1.0.0",
      contact: { name: "IsAgentReady", url: "https://isagentready.com" },
      "x-methodology-version": currentMethodologyVersion,
    },
    servers: [{ url: "https://isagentready.com", description: "Production" }],
    components: {
      ...(typeof components === "object" && components !== null ? components : {}),
      securitySchemes: { bearerAuth },
    },
  };
};
