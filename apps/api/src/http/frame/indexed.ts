/**
 * The search indexing header of the API Worker. A link can bring a JSON document of a preview
 * stage into a search index, so each stage except production marks each response. The rule is
 * in `config/indexing.ts`, which the web Worker also uses.
 */
import * as Arr from "effect/Array";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Record from "effect/Record";
import { indexingHeaders, type SearchIndexing } from "../../config/indexing.ts";

/**
 * Adds `X-Robots-Tag` on a stage that blocks indexing. A WebSocket upgrade and a response with
 * its own `X-Robots-Tag` stay as they are.
 */
export const indexedResponse =
  (indexing: SearchIndexing) =>
  (response: HttpServerResponse.HttpServerResponse): HttpServerResponse.HttpServerResponse => {
    const headers = Arr.filter(
      indexingHeaders(indexing),
      ([name]) => response.headers[name] === undefined,
    );
    return response.status === 101 || headers.length === 0
      ? response
      : HttpServerResponse.setHeaders(response, Record.fromEntries(headers));
  };
