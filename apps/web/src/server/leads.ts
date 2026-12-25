/**
 * Server logic for lead verification and unsubscribe routes.
 * Sends signed tokens only in the JSON request body to the internal API Worker.
 * Never logs token values.
 */
import type { UnsubscribeOutcome, VerifyOutcome } from "../pages/leads/route-data.ts";
import { leadHeaders } from "../shell/leads-private.ts";
import type { ApiFetcher } from "./internal-api.ts";
import { isSameSitePost } from "./site-audit-cookies.ts";

const API_BASE = "https://api.internal/internal/web/leads";
const RETRY_AFTER_DIGITS = /^\d+$/;

type VerifyResult =
  | { readonly kind: "response"; readonly response: Response }
  | {
      readonly kind: "render";
      readonly outcome: VerifyOutcome;
      readonly status: number;
      readonly retryAfter: string | null;
    };

type UnsubscribeResult =
  | { readonly kind: "response"; readonly response: Response }
  | {
      readonly kind: "render";
      readonly outcome: UnsubscribeOutcome;
      readonly status: number;
    };

const VERIFY_STATUS_MAP: Readonly<Record<string, readonly [VerifyOutcome, number]>> = {
  "200:verified": ["verified", 200],
  "200:verified_legacy": ["verified_legacy", 200],
  "400:expired": ["expired", 400],
  "400:invalid": ["invalid", 400],
  "503:enqueue_failed": ["enqueue_failed", 503],
};

const UNSUBSCRIBE_STATUS_MAP: Readonly<Record<string, readonly [UnsubscribeOutcome, number]>> = {
  "200:unsubscribed": ["unsubscribed", 200],
  "400:invalid": ["invalid", 400],
};

const ONE_CLICK_TEXT: Readonly<Record<UnsubscribeOutcome, string>> = {
  unsubscribed: "You have been unsubscribed.",
  invalid: "Invalid unsubscribe link.",
  unavailable: "Something went wrong on our end. Please try again later.",
};

const hasUnsafeRedirectChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) {
      return true;
    }
  }
  return false;
};

const sensitiveHeaders = (extra: Readonly<Record<string, string>> = {}): Headers => {
  const headers = new Headers(extra);
  for (const [name, value] of leadHeaders) {
    headers.set(name, value);
  }
  return headers;
};

const plainResponse = (status: number, body: string): Response =>
  new Response(body, {
    status,
    headers: sensitiveHeaders({ "content-type": "text/plain; charset=utf-8" }),
  });

const forbiddenResponse = (): Response => plainResponse(403, "Forbidden");

const extractStatus = (parsed: unknown): string | null => {
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const status = Reflect.get(parsed, "status");
  return typeof status === "string" ? status : null;
};

const statusField = (response: Response): Promise<string | null> =>
  response.json().then(extractStatus, () => null);

const callInternal = (
  api: ApiFetcher,
  endpoint: "verify" | "unsubscribe",
  request: Request,
  token: string,
): Promise<Response | null> => {
  const clientIp = request.headers.get("cf-connecting-ip");
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(clientIp === null || clientIp === "" ? {} : { "cf-connecting-ip": clientIp }),
  };
  return api
    .fetch(
      new Request(`${API_BASE}/${endpoint}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ token }),
      }),
    )
    .then(
      (response) => response,
      () => null,
    );
};

const retryAfterOf = (response: Response): string | null => {
  const raw = response.headers.get("retry-after")?.trim() ?? "";
  return RETRY_AFTER_DIGITS.test(raw) ? raw : null;
};

const mapVerifyResponse = async (
  response: Response | null,
): Promise<{
  readonly outcome: VerifyOutcome;
  readonly status: number;
  readonly retryAfter: string | null;
}> => {
  if (response === null) {
    return { outcome: "unavailable", status: 503, retryAfter: null };
  }
  if (response.status === 429) {
    await response.body?.cancel();
    return { outcome: "rate_limited", status: 429, retryAfter: retryAfterOf(response) };
  }
  const status = await statusField(response);
  const matched = status === null ? undefined : VERIFY_STATUS_MAP[`${response.status}:${status}`];
  return matched === undefined
    ? { outcome: "unavailable", status: 503, retryAfter: null }
    : { outcome: matched[0], status: matched[1], retryAfter: null };
};

const mapUnsubscribeResponse = async (
  response: Response | null,
): Promise<{ readonly outcome: UnsubscribeOutcome; readonly status: number }> => {
  if (response === null) {
    return { outcome: "unavailable", status: 503 };
  }
  const status = await statusField(response);
  const matched =
    status === null ? undefined : UNSUBSCRIBE_STATUS_MAP[`${response.status}:${status}`];
  return matched === undefined
    ? { outcome: "unavailable", status: 503 }
    : { outcome: matched[0], status: matched[1] };
};

/** Handles `POST /:locale/verify/:token` after enforcing the same-site check. */
export const submitVerify = async (
  api: ApiFetcher,
  request: Request,
  token: string,
): Promise<VerifyResult> => {
  if (!isSameSitePost(request)) {
    return { kind: "response", response: forbiddenResponse() };
  }
  const response = await callInternal(api, "verify", request, token);
  const mapped = await mapVerifyResponse(response);
  return { kind: "render", ...mapped };
};

/** Handles `POST /:locale/unsubscribe/:token` after enforcing the same-site check. */
export const submitUnsubscribe = async (
  api: ApiFetcher,
  request: Request,
  token: string,
): Promise<UnsubscribeResult> => {
  if (!isSameSitePost(request)) {
    return { kind: "response", response: forbiddenResponse() };
  }
  const response = await callInternal(api, "unsubscribe", request, token);
  const mapped = await mapUnsubscribeResponse(response);
  return { kind: "render", ...mapped };
};

/**
 * Handles RFC 8058 `POST /unsubscribe/:token` from mail clients.
 * Exempt from CSRF and same-site origin checks because mail providers POST directly.
 */
export const oneClickUnsubscribe = async (
  api: ApiFetcher,
  request: Request,
  token: string,
): Promise<Response> => {
  const response = await callInternal(api, "unsubscribe", request, token);
  const mapped = await mapUnsubscribeResponse(response);
  return plainResponse(mapped.status, ONE_CLICK_TEXT[mapped.outcome]);
};

/**
 * Handles `GET /unsubscribe/:token` from clickable email links.
 * Redirects to `/en/unsubscribe/:token` without mutating state.
 */
export const redirectLegacyUnsubscribe = (token: string): Response => {
  if (token === "" || hasUnsafeRedirectChar(token)) {
    return plainResponse(404, "Not Found");
  }
  return new Response(null, {
    status: 301,
    headers: sensitiveHeaders({ location: `/en/unsubscribe/${encodeURIComponent(token)}` }),
  });
};
