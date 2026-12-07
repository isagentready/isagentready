/**
 * The conditional `GET` of `Plug.Static` and of the badge controller: a
 * request whose `If-None-Match` lists the entity tag of the response gets
 * `304`. The weak prefix `W/` does not matter, as in the weak comparison
 * of RFC 9110.
 */
import * as Arr from "effect/Array";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Str from "effect/String";

/** The entity tags of `If-None-Match`, without the weak prefix. */
const ifNoneMatch = (header: string | undefined): ReadonlyArray<string> =>
  header === undefined
    ? []
    : Arr.map(Str.split(header, ","), (tag) => {
        const trimmed = Str.trim(tag);
        return Str.startsWith("W/")(trimmed) ? Str.slice(2)(trimmed) : trimmed;
      });

/** Whether the client already has the representation with this entity tag. */
export const notModified = (request: HttpServerRequest.HttpServerRequest, etag: string): boolean =>
  Arr.contains(ifNoneMatch(request.headers["if-none-match"]), etag);
