/**
 * The outbound fetch of the favicon proxy, with the destination policy of
 * the Worker (the options of `FaviconCache.fetch_favicon/2`):
 * - HTTPS only, also after a redirect (`allow_https_downgrade: false`);
 * - a host name on the default port, never an IP literal or `localhost`
 *   (also with a trailing dot);
 * - at most 3 redirects, each checked with the same rules;
 * - 5 seconds per request, no retry;
 * - at most 100 000 body bytes, read as a stream that stops at the limit.
 *
 * A Worker `fetch` leaves Cloudflare to the public internet, so it cannot
 * reach a private address of this service.
 */
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { collectCapped } from "../http/frame/capped.ts";
import type { FetchedIcon } from "./faviconCache.ts";

const MAX_BYTES = 100_000;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 5_000;
const ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp,image/x-icon";

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/u;

/** Whether the URL may be fetched: HTTPS on port 443 to a public host name. */
export const allowedDestination = (url: URL): boolean => {
  const host = Str.replace(/\.+$/u, "")(Str.toLowerCase(url.hostname));
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    host !== "localhost" &&
    !Str.endsWith(".localhost")(host) &&
    Str.includes(".")(host) &&
    !IPV4.test(host) &&
    !Str.includes(":")(host) &&
    !Str.startsWith("[")(host)
  );
};

const parse = (url: string, base?: string): Option.Option<URL> =>
  Option.liftThrowable((input: string) => new URL(input, base))(url);

const fetchOnce = (url: URL, redirects: number): Effect.Effect<Option.Option<FetchedIcon>> =>
  Effect.gen(function* () {
    if (!allowedDestination(url)) {
      return Option.none();
    }
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.execute(
      HttpClientRequest.get(url).pipe(HttpClientRequest.setHeader("accept", ACCEPT)),
    );
    const location = response.headers["location"];
    if (response.status >= 300 && response.status < 400 && location !== undefined) {
      const next = parse(location, url.href);
      return redirects >= MAX_REDIRECTS || Option.isNone(next)
        ? Option.none()
        : yield* fetchOnce(next.value, redirects + 1);
    }
    const body = yield* collectCapped(response.stream, MAX_BYTES, () => "too_large" as const);
    return Option.some({
      status: response.status,
      contentType: response.headers["content-type"],
      body,
    });
  }).pipe(
    Effect.timeout(TIMEOUT_MS),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.orElseSucceed(() => Option.none()),
  );

/** Fetches one icon URL with the policy above. Each failure is `None`. */
export const fetchFavicon = (url: string): Effect.Effect<Option.Option<FetchedIcon>> =>
  Option.match(parse(url), {
    onNone: () => Effect.succeedNone,
    onSome: (parsed) => fetchOnce(parsed, 0),
  });
