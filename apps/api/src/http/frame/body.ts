/**
 * The request parameters of a Phoenix controller (`conn.params`): the query,
 * then the body parsed by `Plug.Parsers` (JSON and URL-encoded forms), with
 * the body winning. Port of the parser setup of `IsagentreadyWeb.Endpoint`.
 *
 * Limits, as `Plug.Parsers` sets them: a body over 1 000 000 bytes gets
 * `413`, a broken JSON body gets `400`. The Worker reads the body as a
 * stream and stops at the limit, so a large body never sits in memory.
 */
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { collectCapped } from "./capped.ts";
import { errorFormat } from "./negotiation.ts";
import { endpointError } from "./problem.ts";

/** The `:length` option of `Plug.Parsers` in the endpoint. */
const BODY_LIMIT_BYTES = 1_000_000;

type Params = Readonly<Record<string, unknown>>;

class BodyTooLarge extends Schema.TaggedError<BodyTooLarge>()(
  "@isagentready/api/BodyTooLarge",
  {},
) {}

/** The body bytes up to `limit`. More bytes fail with `BodyTooLarge`. */
export const readBody = (
  request: HttpServerRequest.HttpServerRequest,
  limit: number,
): Effect.Effect<Uint8Array, BodyTooLarge> => {
  const declared = Number(request.headers["content-length"] ?? "0");
  if (Number.isFinite(declared) && declared > limit) {
    return Effect.fail(new BodyTooLarge());
  }
  return collectCapped(request.stream, limit, () => new BodyTooLarge()).pipe(
    // A body that the client breaks off reads as an empty body, as in Plug.
    Effect.catchIf(
      (error) => !Schema.is(BodyTooLarge)(error),
      () => Effect.succeed(new Uint8Array()),
    ),
  );
};

const decodeJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

const queryParams = (request: HttpServerRequest.HttpServerRequest): Params =>
  Option.match(HttpServerRequest.toURL(request), {
    onNone: () => ({}),
    onSome: (url) => Record.fromEntries(url.searchParams.entries()),
  });

export const mediaType = (request: HttpServerRequest.HttpServerRequest): string =>
  Str.toLowerCase(Str.trim(Str.split(request.headers["content-type"] ?? "", ";")[0] ?? ""));

const isJsonType = (type: string): boolean =>
  type === "application/json" ||
  (Str.startsWith("application/")(type) && Str.endsWith("+json")(type));

/** True when `content-type` is JSON (`application/json` or `application/*+json`). */
export const isJsonMediaType = (request: HttpServerRequest.HttpServerRequest): boolean =>
  isJsonType(mediaType(request));

/** `Plug.Parsers.JSON`: a JSON value that is not an object becomes `%{"_json" => value}`. */
const jsonParams = (value: unknown): Params =>
  Predicate.isObject(value) && !Arr.isArray(value) ? { ...value } : { _json: value };

/** The body parameters that the frame parsed before the router (`Plug.Parsers`). */
export class ParsedBody extends Context.Service<ParsedBody, { readonly params: Params }>()(
  "@isagentready/api/ParsedBody",
) {}

/**
 * Paths that skip `parseBody` on `POST`: outcome imports (`OutcomeParserBypass`)
 * and discoverability observation imports. Discoverability skips pre-parsing so
 * bearer authorization runs before body buffering and raw JSON literals stay
 * intact. Normalized to match `FindMyWay` defaults (matrix suffix, trailing
 * slash, case-insensitive).
 */
const bypassesParsers = (method: string, path: string): boolean => {
  if (method !== "POST") {
    return false;
  }
  const normalized = Str.replace(/\/+$/u, "")(Str.split(path, ";")[0] ?? path);
  return /^\/api\/v1\/monitoring\/sites\/[^/]+\/(?:outcome-imports\/(?:search-console|crawler-log)|discoverability-observations)$/iu.test(
    normalized,
  );
};

const multipartParams = (
  bytes: Uint8Array,
  contentType: string,
): Effect.Effect<Result.Result<Params, "invalid">> =>
  Effect.map(
    Effect.result(
      Effect.tryPromise(() =>
        new Response(Uint8Array.from(bytes), {
          headers: { "content-type": contentType },
        }).formData(),
      ),
    ),
    (form) =>
      Result.map(
        Result.mapError(form, () => "invalid" as const),
        (data) =>
          Record.fromEntries(
            Arr.filter([...data.entries()], (entry): entry is [string, string] =>
              Predicate.isString(entry[1]),
            ),
          ),
      ),
  );

/**
 * `Plug.Parsers` of the endpoint: JSON, URL-encoded forms and multipart
 * forms, at most 1 000 000 bytes. The answer is the body parameters, or the
 * response of the Phoenix endpoint to a body that the parsers refuse: `413`
 * for a body over the limit, `400` for a body that does not parse.
 */
export const parseBody = (
  request: HttpServerRequest.HttpServerRequest,
  path: Option.Option<string>,
): Effect.Effect<Result.Result<Params, HttpServerResponse.HttpServerResponse>> =>
  Effect.gen(function* () {
    const kind = parserOf(mediaType(request));
    if (
      kind === undefined ||
      Option.exists(path, (matched) => bypassesParsers(request.method, matched))
    ) {
      return Result.succeed({});
    }
    const wantsJson = errorFormat(request.headers["accept"]) === "json";
    const body = yield* readBody(request, BODY_LIMIT_BYTES).pipe(Effect.result);
    if (Result.isFailure(body)) {
      return Result.fail(endpointError(413, "Request Entity Too Large", wantsJson));
    }
    const parsed = yield* decodeBody(kind, body.success, request.headers["content-type"] ?? "");
    return Result.mapError(parsed, () => endpointError(400, "Bad Request", wantsJson));
  });

type Parser = "json" | "form" | "multipart";

/** The parsers of the endpoint: `:json`, `:urlencoded` and `:multipart`. */
const parserOf = (type: string): Parser | undefined => {
  if (isJsonType(type)) {
    return "json";
  }
  if (type === "application/x-www-form-urlencoded") {
    return "form";
  }
  return type === "multipart/form-data" ? "multipart" : undefined;
};

const decodeBody = (
  kind: Parser,
  bytes: Uint8Array,
  contentType: string,
): Effect.Effect<Result.Result<Params, "invalid">> => {
  if (kind === "multipart") {
    return multipartParams(bytes, contentType);
  }
  const text = new TextDecoder().decode(bytes);
  if (kind === "form") {
    return Effect.succeed(Result.succeed(Record.fromEntries(new URLSearchParams(text).entries())));
  }
  if (Str.trim(text) === "") {
    return Effect.succeed(Result.succeed({}));
  }
  return Effect.succeed(
    Result.mapBoth(decodeJson(text), {
      onFailure: () => "invalid" as const,
      onSuccess: jsonParams,
    }),
  );
};

/** `conn.params` without the path: the query, then the parsed body, with the body winning. */
export const readParams: Effect.Effect<
  Params,
  never,
  HttpServerRequest.HttpServerRequest | ParsedBody
> = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const body = yield* ParsedBody;
  return { ...queryParams(request), ...body.params };
});
