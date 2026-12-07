/**
 * RFC 9457 problem documents. Port of `IsagentreadyWeb.Api.ProblemController`
 * and of the error views of the Phoenix endpoint (`ErrorHTML`, `ErrorJSON`).
 *
 * A problem keeps the legacy `error` and `message` fields, so the clients of
 * the Phoenix API need no change.
 */
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Str from "effect/String";

const PROBLEM_BASE = "https://isagentready.com/problems";

/** `Phoenix.Controller.json/2` sends JSON with its charset. */
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";

/** `title_for/1` of `ProblemController`. */
const titles: Readonly<Record<number, string>> = {
  400: "Bad request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not found",
  409: "Conflict",
  422: "Validation error",
  429: "Too many requests",
};

const titleFor = (status: number): string => titles[status] ?? "Request failed";

interface ProblemOptions {
  readonly detail?: string;
  readonly title?: string;
  /** Overrides the legacy `error` and `message` fields. */
  readonly legacy?: Readonly<Record<string, unknown>>;
  /** More members, merged last (`ProblemController.respond/4`, `:extra`). */
  readonly extra?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
}

/** The path of a request URL without its query: `conn.request_path`. */
export const requestPath = (url: string): string => {
  const path = Str.split(url, "?")[0] ?? url;
  return Str.startsWith(path, "/") ? path : new URL(path).pathname;
};

/** The body of `ProblemController.respond/4`. */
export const problemBody = (
  path: string,
  status: number,
  code: string,
  options: ProblemOptions = {},
): Record<string, unknown> => {
  const detail = options.detail ?? "The request could not be completed";
  return {
    type: `${PROBLEM_BASE}/${Str.replaceAll(code, "_", "-")}`,
    title: options.title ?? titleFor(status),
    status,
    detail,
    instance: path,
    error: code,
    message: detail,
    ...options.legacy,
    ...options.extra,
  };
};

/**
 * `ProblemController.respond/4` as a response. Phoenix sends a problem as
 * `application/json` with its charset; the Worker keeps that media type.
 */
export const problem = (
  path: string,
  status: number,
  code: string,
  options: ProblemOptions = {},
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(problemBody(path, status, code, options), {
    status,
    contentType: JSON_CONTENT_TYPE,
    headers: options.headers ?? {},
  });

/** `Phoenix.Controller.json/2`: a JSON body with the charset in its media type. */
export const jsonResponse = (
  body: unknown,
  options: { readonly status?: number; readonly headers?: Readonly<Record<string, string>> } = {},
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(body, {
    status: options.status ?? 200,
    contentType: JSON_CONTENT_TYPE,
    headers: options.headers ?? {},
  });

/** `ProblemController.not_found/2`: the answer to each unknown path under `/api`. */
export const apiNotFound = (path: string): HttpServerResponse.HttpServerResponse =>
  problem(path, 404, "not_found", {
    title: "Not found",
    detail: "The requested API resource was not found",
  });

/**
 * The answer of the Phoenix endpoint to an exception: `ErrorJSON` for a
 * client that accepts JSON, otherwise the status message of `ErrorHTML`.
 */
export const endpointError = (
  status: number,
  message: string,
  acceptsJson: boolean,
): HttpServerResponse.HttpServerResponse =>
  acceptsJson
    ? HttpServerResponse.jsonUnsafe(
        { errors: { detail: message } },
        { status, contentType: JSON_CONTENT_TYPE },
      )
    : HttpServerResponse.text(message, { status, contentType: "text/html; charset=utf-8" });
