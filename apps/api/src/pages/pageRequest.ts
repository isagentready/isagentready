/**
 * The request parts that the view-model routes of the pages share: the
 * locale of the path, the URL of the request and the JSON answer.
 */
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import { jsonResponse } from "../http/frame/problem.ts";

export type PageLocale = "en" | "nl";

/** The view models are not cached: the web page sets the cache rule. */
const NO_STORE = { "cache-control": "no-store" } as const;

export const pageLocale = (value: string | undefined): PageLocale | null =>
  value === "en" || value === "nl" ? value : null;

/** The URL of the request. The router always gives one; the fallback has no query. */
export const requestUrl: Effect.Effect<URL, never, HttpServerRequest.HttpServerRequest> =
  Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
    Option.getOrElse(HttpServerRequest.toURL(request), () => new URL("https://api.internal/")),
  );

export const pageJson = (body: unknown): HttpServerResponse.HttpServerResponse =>
  jsonResponse(body, { headers: NO_STORE });

export const pageNotFound = (): HttpServerResponse.HttpServerResponse =>
  jsonResponse({ error: "not_found" }, { status: 404, headers: NO_STORE });
