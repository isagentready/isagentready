import * as cf from "cloudflare:workers";
import type { WebsiteEnv } from "../Website.ts";

declare global {
  namespace Cloudflare {
    interface Env extends WebsiteEnv {}
  }
}

/**
 * Returns the Worker bindings. The TanStack Start dev server evaluates route
 * modules outside a request, so a top-level read of `env` fails there.
 * Call this function inside a server handler.
 */
export const workerEnv = (): WebsiteEnv => cf.env;
