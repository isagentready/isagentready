/**
 * The stage setting of the rankings rebuild notice. After the cutover, the rankings are empty
 * until each site has a scan under the new methodology. The production stage sets
 * `RANKINGS_REBUILD_NOTICE=true` in `.env.production`. The operator removes that line after the
 * cohort rescan and deploys again (docs/operations/cutover.md, step 20). Each other stage does
 * not set it, so the notice is off. A value that is not a boolean stops the deploy.
 * `shell/config.ts` reads the bound text.
 */
import * as Config from "effect/Config";

/** The plain text binding of the setting: `true` or `false`. */
export const rankingsNoticeBindings = {
  RANKINGS_REBUILD_NOTICE: Config.Boolean("RANKINGS_REBUILD_NOTICE").pipe(
    Config.withDefault(false),
    Config.map((on): string => (on ? "true" : "false")),
  ),
};
