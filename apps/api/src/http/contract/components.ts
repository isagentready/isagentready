/** Every component schema of the contract, also the ones that only document an input. */
import * as Arr from "effect/Array";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Benchmarks from "./schemas/Benchmarks.ts";
import * as Discoverability from "./schemas/Discoverability.ts";
import * as Methodology from "./schemas/Methodology.ts";
import * as Monitoring from "./schemas/Monitoring.ts";
import * as Outcomes from "./schemas/Outcomes.ts";
import * as Problem from "./schemas/Problem.ts";
import * as Rankings from "./schemas/Rankings.ts";
import * as Scans from "./schemas/Scans.ts";

const modules: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  Benchmarks,
  Discoverability,
  Methodology,
  Monitoring,
  Outcomes,
  Problem,
  Rankings,
  Scans,
];

/** The identified schemas of each module become components; the shared shapes stay inline. */
export const componentSchemas: ReadonlyArray<Schema.Top> = Arr.filter(
  Arr.flatMap(modules, (module) => Record.values(module)),
  Schema.isSchema,
);
