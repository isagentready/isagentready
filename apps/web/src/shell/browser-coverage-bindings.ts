/**
 * The Fallow Cloud browser coverage configuration of the web Worker. Browser coverage is off by
 * default and turns on only when the deploy opts in with `FALLOW_BROWSER_COVERAGE` (`true` or `1`)
 * alongside a repo-scoped `fallow_pub_k1_` publishable key (`FALLOW_BROWSER_INGEST_KEY`) and
 * `FALLOW_COMMIT_SHA` (`tools/deploy` sets it). `shell/config.ts` validates the opt-in flag, key
 * prefix, commit SHA, and ingest endpoint.
 */
import * as Config from "effect/Config";

/** The plain text bindings of browser coverage. An unset value binds an empty text. */
export const browserCoverageBindings = {
  FALLOW_BROWSER_COVERAGE: Config.String("FALLOW_BROWSER_COVERAGE").pipe(Config.withDefault("")),
  FALLOW_BROWSER_INGEST_KEY: Config.String("FALLOW_BROWSER_INGEST_KEY").pipe(
    Config.withDefault(""),
  ),
  FALLOW_COMMIT_SHA: Config.String("FALLOW_COMMIT_SHA").pipe(Config.withDefault("")),
  FALLOW_API_URL: Config.String("FALLOW_API_URL").pipe(Config.withDefault("")),
  FALLOW_PROJECT_ID: Config.String("FALLOW_PROJECT_ID").pipe(Config.withDefault("")),
};
