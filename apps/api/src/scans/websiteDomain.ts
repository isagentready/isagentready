/**
 * The stored website domain of a canonical domain.
 *
 * `scanTarget` and `publicDomain` give an internationalized domain in its
 * Unicode form. An older website row can hold the ASCII (`xn--`) form of the
 * same host. A lookup and a new scan use that older row when no row holds the
 * Unicode form, so the history of the site stays on one row.
 */
import type { QueryError } from "@isagentready/db/Errors";
import { Scanning } from "@isagentready/db/Scanning";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { toAsciiHost } from "./asciiHost.ts";
import { publicDomain } from "./target.ts";

/** The canonical `domain`, or its ASCII form when only an older row holds that form. */
export const storedWebsiteDomain = (domain: string): Effect.Effect<string, QueryError, Scanning> =>
  Effect.gen(function* () {
    const ascii = toAsciiHost(domain);
    if (Option.isNone(ascii) || ascii.value === domain) {
      return domain;
    }
    const scanning = yield* Scanning;
    const existing = yield* scanning.existingWebsiteDomains([domain, ascii.value]);
    return !existing.includes(domain) && existing.includes(ascii.value) ? ascii.value : domain;
  });

/** `publicDomain` of a route value, resolved to its stored website domain. */
export const publicWebsiteDomain = (
  input: string,
): Effect.Effect<string | undefined, QueryError, Scanning> => {
  const domain = publicDomain(input);
  return domain === undefined ? Effect.undefined : storedWebsiteDomain(domain);
};

/** A scan target with the domain of its stored website row. */
export const storedWebsiteTarget = (target: {
  readonly url: string;
  readonly domain: string;
}): Effect.Effect<{ readonly url: string; readonly domain: string }, QueryError, Scanning> =>
  Effect.map(storedWebsiteDomain(target.domain), (domain) => ({ url: target.url, domain }));
