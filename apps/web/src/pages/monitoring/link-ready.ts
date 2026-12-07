/**
 * The server function that tells a confirmation page whether the link cookie
 * holds a token. The route loaders call it, so this module holds only the
 * server function: the build removes its handler and its server imports from
 * the browser bundle.
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { linkToken } from "../../server/monitoring.ts";
import type { LinkKind } from "./paths.ts";

const linkKindInput = (input: unknown): LinkKind =>
  input === "email" || input === "recovery" ? input : "access";

/**
 * True when the link cookie of the request holds a token of the kind. The
 * cookie is `HttpOnly`, so only the server can read it. Without a token, the
 * page keeps the confirmation button disabled, as Phoenix does.
 */
export const loadLinkReady = createServerFn({ method: "GET" })
  .validator(linkKindInput)
  .handler(({ data }): boolean => linkToken(getRequest(), data) !== null);
