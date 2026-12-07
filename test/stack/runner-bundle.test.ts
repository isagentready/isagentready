/**
 * The runner bundle of a deploy with coverage. The file deploys no stack.
 *
 * The container provider of Alchemy bundles a runner two times: `diff` bundles it for the image
 * hash of an existing runner, and create or update bundles it for the image. `diff` gives the
 * props to `stripEffects` first. Both bundles must hold the counters and have the same hash, or
 * each deploy fails or updates every runner image (#260).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Bundle from "alchemy/Bundle";
import { stripEffects } from "alchemy/Diff";
import * as Effect from "effect/Effect";
import { fileURLToPath } from "node:url";
import { coverageContainerSettings } from "../../apps/scan-runner/src/fallowCloud/runnerCoverage.ts";

/** A runner source file without imports below `apps/`, so the plugin instruments it. */
const ENTRY = fileURLToPath(
  new URL("../../apps/scan-runner/src/scan/instances.ts", import.meta.url),
);

const settings = coverageContainerSettings({
  FALLOW_INGEST_KEY: "fallow_pub_k1_lane-test-value",
  FALLOW_COMMIT_SHA: "0123456789abcdef0123456789abcdef01234567",
});

/** Bundles the entry with the plugins of `build`, and gives the code and the hash. */
const bundleWith = (build: typeof settings.build) =>
  Bundle.build(
    { input: ENTRY, platform: "node", plugins: build?.input.plugins },
    { format: "esm" },
  ).pipe(
    Effect.map(({ files: [entry], hash }) => ({
      hash,
      code:
        typeof entry.content === "string" ? entry.content : new TextDecoder().decode(entry.content),
    })),
  );

describe("the runner bundle with coverage", () => {
  it.effect("holds the counters when Alchemy creates or updates a runner image", () =>
    Effect.gen(function* () {
      const { code } = yield* bundleWith(settings.build);
      expect(code).toContain("apps/scan-runner/src/scan/instances.ts");
      expect(code).toContain("__coverage__");
    }),
  );

  it.effect("has the same hash when Alchemy compares the props of an existing runner", () =>
    Effect.gen(function* () {
      const applied = yield* bundleWith(settings.build);
      const compared = yield* bundleWith(stripEffects(settings).build);
      expect(compared.code).toContain("__coverage__");
      expect(compared.hash).toBe(applied.hash);
    }),
  );
});
