/**
 * The service binding of the API Worker for the internal endpoints. Each
 * request gets the shared secret in the header `x-internal-secret`, which
 * the API Worker requires on `/internal/*` and `/pages/*` (`apps/api/src/http/frame/internal.ts`).
 */

/** The part of a service binding that the web server calls use. */
export type ApiFetcher = { readonly fetch: (request: Request) => Promise<Response> };

/** The header that carries the shared secret. */
const INTERNAL_SECRET_HEADER = "x-internal-secret";

/** The binding with the shared secret on each request. */
export const internalApi = (env: {
  readonly API: ApiFetcher;
  readonly INTERNAL_API_SECRET?: unknown;
}): ApiFetcher => ({
  fetch: (request) => {
    const headers = new Headers(request.headers);
    const secret = env.INTERNAL_API_SECRET;
    headers.set(INTERNAL_SECRET_HEADER, typeof secret === "string" ? secret : "");
    return env.API.fetch(new Request(request, { headers }));
  },
});
