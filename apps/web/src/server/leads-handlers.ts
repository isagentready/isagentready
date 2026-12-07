/**
 * TanStack Start server handlers for lead verification and unsubscribe routes.
 * Bridges the Worker bindings and response status/headers to the pure handlers in `leads.ts`.
 */
import { setResponseHeader, setResponseStatus } from "@tanstack/react-start/server";
import type { UnsubscribeOutcome, VerifyOutcome } from "../pages/leads/route-data.ts";
import { workerEnv } from "./env.ts";
import { internalApi } from "./internal-api.ts";
import {
  oneClickUnsubscribe,
  redirectLegacyUnsubscribe,
  submitUnsubscribe,
  submitVerify,
} from "./leads.ts";

/** Runs `POST /:locale/verify/:token` and passes the outcome to the same-request render. */
export const postVerify = async <A>(
  request: Request,
  token: string,
  next: (options: { context: { leadVerifyOutcome: VerifyOutcome } }) => A | Promise<A>,
): Promise<Response | A> => {
  const result = await submitVerify(internalApi(workerEnv()), request, token);
  if (result.kind === "response") {
    return result.response;
  }
  setResponseStatus(result.status);
  if (result.retryAfter !== null) {
    setResponseHeader("retry-after", result.retryAfter);
  }
  return next({ context: { leadVerifyOutcome: result.outcome } });
};

/** Runs `POST /:locale/unsubscribe/:token` and passes the outcome to the same-request render. */
export const postUnsubscribe = async <A>(
  request: Request,
  token: string,
  next: (options: { context: { leadUnsubscribeOutcome: UnsubscribeOutcome } }) => A | Promise<A>,
): Promise<Response | A> => {
  const result = await submitUnsubscribe(internalApi(workerEnv()), request, token);
  if (result.kind === "response") {
    return result.response;
  }
  setResponseStatus(result.status);
  return next({ context: { leadUnsubscribeOutcome: result.outcome } });
};

/** Runs RFC 8058 `POST /unsubscribe/:token`. */
export const postOneClickUnsubscribe = (request: Request, token: string): Promise<Response> =>
  oneClickUnsubscribe(internalApi(workerEnv()), request, token);

/** Redirects `GET /unsubscribe/:token` to `/en/unsubscribe/:token` without side effects. */
export const getLegacyUnsubscribe = (token: string): Response => redirectLegacyUnsubscribe(token);
