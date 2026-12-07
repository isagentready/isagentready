import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Str from "effect/String";

/** One SQL migration file of this package. */
interface Migration {
  readonly name: string;
  readonly sql: string;
}

const files: Record<string, string> = import.meta.glob("../../migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
});

const byName = Order.mapInput(Order.String, (migration: Migration) => migration.name);

/**
 * The SQL migrations in the order that D1 applies them: the order of the file
 * names. The order test checks that each name has a unique number prefix.
 */
export const migrations: ReadonlyArray<Migration> = Arr.sort(
  Arr.map(Record.toEntries(files), ([path, sql]) => ({
    name: Arr.lastNonEmpty(Str.split(path, "/")),
    sql,
  })),
  byName,
);
