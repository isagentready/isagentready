/**
 * The Workers Routes of the web Worker (docs/operations/cutover.md, gaps 1 and 12). Only the
 * production stage gets routes: the apex and the `www` host of each site of `site.ts`, and of each
 * zone that the Worker redirects to the main site (`redirects.ts`). A route takes the
 * traffic of a proxied DNS record and leaves the record as it is, so the records of Fly stay in
 * place for the rollback. A custom domain needs a hostname without a record, so the stack uses
 * routes. The Worker redirects `www` to the apex itself (`site.ts`, `pipeline.ts`).
 *
 * The stage comes from `ISAGENTREADY_ENV`. The deploy tool lets `production` run only on the
 * stage `prd` (`tools/deploy/src/stages.ts`).
 */

/** A Workers Route: a URL pattern in a Cloudflare zone of the account. */
type ZoneRoute = {
  readonly pattern: string;
  readonly zoneName: string;
};

/** The zone of each site. Each name equals the `host` of a site in `site.ts`; a test checks it. */
export const SITE_ZONES: ReadonlyArray<string> = ["isagentready.com", "webmcpaudit.com"];

/**
 * The zones that serve no site. The Worker sends each request of such a zone to `isagentready.com`
 * with a 301 (`hostRedirect` in `redirects.ts`), as Phoenix does. A test checks the redirect.
 */
export const REDIRECT_ZONES: ReadonlyArray<string> = ["isagentready.nl"];

/** The routes of a stage: six for production, none for each other stage. */
export const zoneRoutes = (stage: unknown): Array<ZoneRoute> =>
  stage === "production"
    ? [...SITE_ZONES, ...REDIRECT_ZONES].flatMap((zone) => [
        { pattern: `${zone}/*`, zoneName: zone },
        { pattern: `www.${zone}/*`, zoneName: zone },
      ])
    : [];
