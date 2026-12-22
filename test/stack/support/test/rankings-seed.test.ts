/**
 * The seed of the rankings and the link filter of the UI property lane. The test runs the seed
 * in SQLite and reads the domains back, so a website that only the seed knows makes it fail.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { isSeededRankingLink } from "../../ui-properties/spec/routes.ts";
import { writeSeededMigrations } from "../rankingsSeed.ts";
import { SEEDED_REPORT_DOMAINS } from "../../ui-properties/spec/seededDomains.ts";

const root = fileURLToPath(new URL("../../../..", import.meta.url));

const Rows = Schema.Array(Schema.Struct({ domain: Schema.String }));

/** The domains with a completed scan, from a database with the product migrations and the seed. */
const completedDomains = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* Effect.acquireRelease(writeSeededMigrations(root), (target) =>
    Effect.orDie(fs.remove(target, { recursive: true })),
  );
  const db = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(":memory:")),
    (database) => Effect.sync(() => database.close()),
  );
  for (const name of Arr.sort(yield* fs.readDirectory(directory), Order.String)) {
    db.exec(yield* fs.readFileString(path.join(directory, name)));
  }
  const rows = yield* Schema.decodeUnknownEffect(Rows)(
    db
      .prepare(
        `SELECT DISTINCT w.domain FROM websites AS w JOIN scans AS s ON s.website_id = w.id
         WHERE s.status = 'completed'`,
      )
      .all(),
  );
  return Arr.map(rows, (row) => row.domain);
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("skips the report, snapshot and compare links of each seeded website", () =>
  Effect.gen(function* () {
    const domains = yield* completedDomains;
    expect(domains.length).toBeGreaterThan(0);
    const links = Arr.flatMap(domains, (domain) => {
      const segment = encodeURIComponent(domain);
      return [
        `/en/scan/${segment}`,
        `/nl/scan/${segment}/snapshots/00000002-0000-4000-8000-000000000001`,
        `/en/compare/site-41.fixture.test/${segment}`,
      ];
    });
    expect(Arr.filter(links, (link) => !isSeededRankingLink(link))).toEqual([]);
  }),
);

it.effect("writes a website with a completed scan for each domain of the list", () =>
  Effect.gen(function* () {
    expect(Arr.sort(yield* completedDomains, Order.String)).toEqual(
      Arr.sort(SEEDED_REPORT_DOMAINS, Order.String),
    );
  }),
);

it("keeps the links to the scanned websites and to the other pages", () => {
  const links = ["/en/scan/site-41.fixture.test", "/en/compare", "/en/rankings", null];
  expect(Arr.filter(links, isSeededRankingLink)).toEqual([]);
});
