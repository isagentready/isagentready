import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import type { DatabaseServices, SqlBatch } from "../../src/Sql.ts";
import { sqliteTestLayer } from "./sqlite-client.ts";

/** The services of a context layer on a fresh SQLite database. */
export const databaseLayer: Layer.Layer<DatabaseServices> = Layer.merge(
  sqliteTestLayer,
  SecureRandom.layerWebCrypto,
);

/**
 * A context layer and the raw SQL client on one fresh database. A test uses
 * the SQL client to set up rows and to read the result.
 */
export const withDatabase = <A, E>(
  layer: Layer.Layer<A, E, DatabaseServices>,
): Layer.Layer<A | SqlClient.SqlClient | SqlBatch | SecureRandom.SecureRandom, E> =>
  layer.pipe(Layer.provideMerge(databaseLayer));
