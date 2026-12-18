import * as Cloudflare from "@alchemy.run/cloudflare";
import Api from "@isagentready/api";
import { websiteObservability } from "@isagentready/api/observability";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { searchIndexing } from "@isagentready/api/indexing";
import { analyticsBindings } from "./shell/analytics-bindings.ts";
import { websiteAssets } from "./shell/asset-headers.ts";
import { browserCoverageBindings } from "./shell/browser-coverage-bindings.ts";
import { rankingsNoticeBindings } from "./shell/rankings-notice-binding.ts";
import { zoneRoutes } from "./shell/zone-routes.ts";

/** The bindings of the web Worker. */
const websiteEnv = {
  API: Api,
  // The shared secret of the internal endpoints of the API Worker (`server/internal-api.ts`).
  INTERNAL_API_SECRET: Config.Redacted("INTERNAL_API_SECRET").pipe(
    Config.withDefault(Redacted.make("")),
  ),
  // The PostHog project of the stage (`shell/analytics-bindings.ts`), read by `shell/config.ts`.
  ...analyticsBindings,
  // The Fallow Cloud browser coverage settings of the stage (`shell/browser-coverage-bindings.ts`).
  ...browserCoverageBindings,
  // The public contact address of the contact page (`shell/config.ts`).
  CONTACT_EMAIL: Config.String("CONTACT_EMAIL").pipe(Config.withDefault("")),
  // The rankings rebuild notice of the stage (`shell/rankings-notice-binding.ts`).
  ...rankingsNoticeBindings,
};

/** The stage of the deploy. Only `production` allows search indexing (`@isagentready/api/indexing`). */
const stageConfig = Config.String("ISAGENTREADY_ENV").pipe(Config.withDefault("development"));

/**
 * The bindings, the asset layer settings, the observability settings and the Workers Routes of
 * the web Worker. Only the production stage gets routes (`shell/zone-routes.ts`). The stack lane
 * deploys the same Worker from a production build (`alchemy.run.ts`) with these props.
 */
export const websiteProps = Effect.gen(function* () {
  const stage = yield* stageConfig;
  return {
    env: { ...websiteEnv, ISAGENTREADY_ENV: stage },
    observability: websiteObservability,
    routes: zoneRoutes(stage),
    // The cache rule of the hashed build files, plus the indexing rules of the stage (`shell/asset-headers.ts`).
    assets: websiteAssets(searchIndexing(stage)),
  };
}).pipe(Effect.orDie);

/** The TanStack Start application. Alchemy builds it with Vite and deploys it as a Worker. */
export class Website extends Cloudflare.Website.Vite<Website>()(
  "Website",
  Effect.map(websiteProps, (props) => ({ rootDir: "apps/web", ...props })),
) {}

export type WebsiteEnv = Cloudflare.InferEnv<typeof Website>;
