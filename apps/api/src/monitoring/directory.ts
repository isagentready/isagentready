/**
 * The `WebsiteDirectory` and the `SecurityReporter` of the Worker.
 *
 * `WebsiteDirectory.findOrCreate` applies the URL rules of the scan pipeline
 * (`scanTarget`) and finds or creates the website row. A refused URL gives
 * `InvalidInput` (`url`, `invalid_url`). Elixir also resolves the host and
 * refuses a private address (`Scanning.validate_scan_url/1`); the Worker
 * cannot resolve a host, so the scan runner refuses such an address later.
 */
import type { WebsiteRow } from "@isagentready/db/Rows";
import { Scanning } from "@isagentready/db/Scanning";
import { InvalidInput } from "@isagentready/monitoring/Errors";
import { SecurityReporter, WebsiteDirectory } from "@isagentready/monitoring/Services";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { scanTarget } from "../scans/target.ts";
import { storedWebsiteTarget } from "../scans/websiteDomain.ts";

/** The website of a URL, or `InvalidInput`. A database failure is a defect. */
const findOrCreateWebsite = (url: string): Effect.Effect<WebsiteRow, InvalidInput, Scanning> =>
  Effect.gen(function* () {
    const target = scanTarget(url);
    if (!target.ok) {
      return yield* new InvalidInput({ field: "url", code: "invalid_url" });
    }
    const scanning = yield* Scanning;
    const stored = yield* Effect.orDie(storedWebsiteTarget(target));
    return yield* scanning.findOrCreateWebsite(stored).pipe(Effect.orDie);
  });

export const websiteDirectoryLayer: Layer.Layer<WebsiteDirectory, never, Scanning> = Layer.effect(
  WebsiteDirectory,
  Effect.map(Effect.service(Scanning), (scanning) =>
    WebsiteDirectory.of({
      findOrCreate: (url) =>
        findOrCreateWebsite(url).pipe(Effect.provideService(Scanning, scanning)),
    }),
  ),
);

/** A structured log line with ids only. */
export const securityReporterLayer: Layer.Layer<SecurityReporter> = Layer.succeed(
  SecurityReporter,
  SecurityReporter.of({
    membershipConflict: (input) =>
      Effect.logWarning("Monitoring membership conflict").pipe(
        Effect.annotateLogs({
          event: "monitoring.membership_conflict",
          accountId: input.accountId,
          siteId: input.siteId,
        }),
      ),
  }),
);
