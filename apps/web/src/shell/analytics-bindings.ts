/**
 * The PostHog configuration of the web Worker. A port of the `:posthog`
 * configuration of `config/runtime.exs`. Each stage sets the values in
 * `.env.<stage>`: production has the project token and the host, a preview
 * stage has neither, so analytics and the consent controls stay off there.
 * The token is the public client key of the project; it stays out of the
 * source all the same. `shell/config.ts` reads both values.
 */
import * as Config from "effect/Config";

/** The plain text bindings of the two values. An unset value binds an empty text. */
export const analyticsBindings = {
  POSTHOG_PROJECT_TOKEN: Config.String("POSTHOG_PROJECT_TOKEN").pipe(Config.withDefault("")),
  POSTHOG_HOST: Config.String("POSTHOG_HOST").pipe(Config.withDefault("")),
};
