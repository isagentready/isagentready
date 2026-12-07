import * as Effect from "effect/Effect";
import { actorSiteId, type SiteActor } from "@isagentready/db/SiteActor";
import { NotFound } from "./Errors.ts";

export {
  actorSiteId,
  authorizationStatements,
  type SiteActor,
  type Requirement,
} from "@isagentready/db/SiteActor";

/**
 * The site of an action, when it is the site of the actor. An actor of one
 * site never acts on another site, also when a caller passes another site
 * id: the authorization statements check the site of the actor.
 */
export const actorTarget = (actor: SiteActor, siteId: string): Effect.Effect<string, NotFound> =>
  actorSiteId(actor) === siteId ? Effect.succeed(siteId) : Effect.fail(new NotFound());
