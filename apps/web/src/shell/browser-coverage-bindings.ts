/**
 * The Fallow Cloud browser coverage configuration of the web Worker. Each stage sets
 * `FALLOW_BROWSER_INGEST_KEY` in `.env.<stage>` (`tools/deploy` sets `FALLOW_COMMIT_SHA`):
 * production binds a repo-scoped `fallow_pub_k1_` publishable key; preview and local development
 * bind empty strings, so browser coverage stays off there. `shell/config.ts` validates the key
 * prefix, commit SHA and ingest endpoint.
 */
import * as Config from "effect/Config";

/** The plain text bindings of browser coverage. An unset value binds an empty text. */
export const browserCoverageBindings = {
  FALLOW_BROWSER_INGEST_KEY: Config.String("FALLOW_BROWSER_INGEST_KEY").pipe(
    Config.withDefault(""),
  ),
  FALLOW_COMMIT_SHA: Config.String("FALLOW_COMMIT_SHA").pipe(Config.withDefault("")),
  FALLOW_API_URL: Config.String("FALLOW_API_URL").pipe(Config.withDefault("")),
  FALLOW_PROJECT_ID: Config.String("FALLOW_PROJECT_ID").pipe(Config.withDefault("")),
};
