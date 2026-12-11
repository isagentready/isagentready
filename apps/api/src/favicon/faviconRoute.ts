/**
 * `GET /favicon/{domain}`: the favicon proxy. Port of
 * `IsagentreadyWeb.FaviconController`. A found icon is fresh for a day and may
 * be served stale for a week while the browser checks it again: an icon can
 * change when the site gets a new logo, so it is not immutable.
 * A domain without an icon gets `204` (the `<img>` error still fires, but the
 * console logs no failed request), cached for 30 minutes; an unknown domain
 * gets `204` without a cache, as it may get its first scan soon. A lookup
 * over the hourly limit of the client gets `204` without a cache too.
 */
import { downcase } from "@isagentready/scanner/elixir";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import { clientIp } from "../http/frame/frame.ts";
import { toAsciiHost } from "../scans/asciiHost.ts";
import { getFavicon } from "./faviconCache.ts";

const HIT_CACHE = "public, max-age=86400, stale-while-revalidate=604800";
const MISS_CACHE = "public, max-age=1800";

const noIcon = (cacheControl: string): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.empty({ status: 204, headers: { "cache-control": cacheControl } });

export const faviconRoute = HttpRouter.add(
  "GET",
  "/favicon/:domain",
  Effect.gen(function* () {
    const params = yield* HttpRouter.params;
    const domain = downcase(params["domain"] ?? "");
    if (Option.isNone(toAsciiHost(domain))) {
      return HttpServerResponse.empty({ status: 400 });
    }
    const request = yield* HttpServerRequest.HttpServerRequest;
    const result = yield* getFavicon(domain, clientIp(request));
    switch (result._tag) {
      case "Found":
        return HttpServerResponse.uint8Array(result.icon.body, {
          contentType: result.icon.contentType,
          headers: { "cache-control": HIT_CACHE, "x-content-type-options": "nosniff" },
        });
      case "NotFound":
        return noIcon(MISS_CACHE);
      case "UnknownDomain":
      case "Deferred":
        return noIcon("no-store");
      default: {
        const exhaustive: never = result;
        return exhaustive;
      }
    }
  }).pipe(Effect.orDie),
);
