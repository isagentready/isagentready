/** The output of `pnpm scan` with `--json` and `--out`, on the replay of the fixture site. */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestConsole from "effect/testing/TestConsole";
import { runFixtureScan } from "./support/fixture-scan.ts";

describe("pnpm scan --json --out", () => {
  it.effect.each([{ mode: [] }, { mode: ["--page"] }])(
    "writes the file and prints only the JSON, with the flags $mode",
    ({ mode }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const out = path.join(yield* fs.makeTempDirectoryScoped(), "scan.json");
        yield* runFixtureScan([...mode, "--json", "--out", out]);
        const lines = yield* TestConsole.logLines;
        expect(lines).toHaveLength(1);
        expect(yield* fs.readFileString(out)).toBe(lines[0]);
        expect(String(lines[0])).toMatch(/^\{.*\}$/s);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    60_000,
  );
});
