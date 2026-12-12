/**
 * `GET /badge/{domain}.svg`: the embeddable readiness badge. Port of
 * `IsagentreadyWeb.BadgeController`.
 *
 * A ranked badge changes at most once per scan, so caches keep it for an
 * hour. A "not scanned" badge can turn into a grade minutes later, so caches
 * keep it for 5 minutes. The `ETag` is the first 32 hex characters of the
 * SHA-256 of the SVG; a matching `If-None-Match` gets `304`.
 */
import { Rankings } from "@isagentready/db/Rankings";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { notModified } from "../http/frame/conditional.ts";
import { publicWebsiteDomain } from "../scans/websiteDomain.ts";
import { neutralBadge, rankedBadge } from "./badgeSvg.ts";

const EXTENSION = ".svg";
const RANKED_CACHE = "public, max-age=3600";
const SHORT_CACHE = "public, max-age=300";

const badgeLabels = {
  "not-measurable": "not measurable",
  incomplete: "incomplete",
  unavailable: "score unavailable",
} as const;

/** `send_resp(conn, 404, "Not found")`: a body without a media type. */
const notFound = HttpServerResponse.raw(new TextEncoder().encode("Not found"), { status: 404 });

const etagOf = (svg: string): Effect.Effect<string> =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(svg))),
    (digest) => `"${Str.slice(0, 32)(Hex.encode(new Uint8Array(digest)))}"`,
  );

const badge = (file: string) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!Str.endsWith(EXTENSION)(file)) {
      return notFound;
    }
    const domain = yield* publicWebsiteDomain(Str.slice(0, file.length - EXTENSION.length)(file));
    if (domain === undefined) {
      return notFound;
    }
    const rankings = yield* Rankings;
    const ranked = yield* rankings.badge(domain);
    const [svg, cacheControl] = Option.match(ranked, {
      onNone: () => [neutralBadge("not scanned"), SHORT_CACHE] as const,
      onSome: (row) =>
        "outcome" in row
          ? ([
              neutralBadge(badgeLabels[row.outcome]),
              row.outcome === "unavailable" ? SHORT_CACHE : RANKED_CACHE,
            ] as const)
          : ([rankedBadge(row.score, row.grade), RANKED_CACHE] as const),
    });
    const etag = yield* etagOf(svg);
    const headers = {
      "cache-control": cacheControl,
      etag,
      "x-content-type-options": "nosniff",
    };
    return notModified(request, etag)
      ? HttpServerResponse.empty({ status: 304, headers })
      : HttpServerResponse.text(svg, {
          contentType: "image/svg+xml; charset=utf-8",
          headers,
        });
  });

export const badgeRoute = HttpRouter.add(
  "GET",
  "/badge/:file",
  Effect.gen(function* () {
    const params = yield* HttpRouter.params;
    return yield* badge(params["file"] ?? "");
  }).pipe(Effect.orDie),
);
