/**
 * The comparison command on the synthetic recordings of the local fixture
 * site (`lib/outbound-transport/test/recordings`). The recordings hold no
 * real site data. The fixture site ran with a body limit of 50 000 bytes and
 * on 127.0.0.1.
 */
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ipv4 } from "@isagentready/outbound-transport/ip-address";
import { isJsonObject } from "@isagentready/scanner/json";
import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Command } from "effect/cli";
import { Fetcher, makeFetcher } from "@isagentready/scanner/fetcher";
import { parityScanCommand } from "../src/command.ts";
import { withAdviceUpdates } from "../src/advice-updates.ts";
import { compareResults } from "../src/compare.ts";
import { replaySession } from "../src/replay.ts";
import { runSite, semanticsIsPorted } from "../src/run.ts";

const recordings = fileURLToPath(
  new URL("../../../lib/outbound-transport/test/recordings", import.meta.url),
);

const options = { trustedAddresses: [ipv4(127, 0, 0, 1)], maxBodySize: 50_000 };

/** Runs the command with `args` and `env`, and gives its failure, if any. */
const command = (args: ReadonlyArray<string>, env: Readonly<Record<string, string>>) =>
  Command.runWith(parityScanCommand, { version: "1.0.0" })(args).pipe(
    Effect.flip,
    Effect.provide(
      Layer.mergeAll(NodeServices.layer, ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
    ),
  );

describe("pnpm parity:scan on synthetic recordings", () => {
  it.effect.each(["fixture-site", "closing-site"])(
    "replays %s with the recorded result, without a miss",
    (site) =>
      Effect.gen(function* () {
        const session = yield* replaySession(`${recordings}/${site}`, options);
        // The recorded advice texts get the corrections of later standards reviews.
        const recorded =
          session.result === undefined ? undefined : withAdviceUpdates(session.result);
        const outcome = yield* runSite(
          { ...session, result: isJsonObject(recorded) ? recorded : undefined },
          yield* semanticsIsPorted,
        );
        expect(outcome.kind).toBe("compared");
        if (outcome.kind === "compared") {
          expect(outcome.replayNotes).toEqual([]);
          expect(outcome.differences).toEqual([]);
        }
      }).pipe(Effect.provide(NodeServices.layer)),
    60_000,
  );

  it.effect(
    "finds the difference when the replay uses another body limit",
    () =>
      Effect.gen(function* () {
        const session = yield* replaySession(`${recordings}/fixture-site`, {
          trustedAddresses: options.trustedAddresses,
        });
        const outcome = yield* runSite(session, yield* semanticsIsPorted);
        expect(outcome.kind === "compared" ? outcome.differences.length : 0).toBeGreaterThan(0);
      }).pipe(Effect.provide(NodeServices.layer)),
    60_000,
  );

  it.effect(
    "reports a defect outside a checker as a defect, not as a stalled call",
    () =>
      Effect.gen(function* () {
        const session = yield* replaySession(`${recordings}/fixture-site`, options);
        const dying = Layer.succeed(Fetcher)(
          makeFetcher({
            exchange: () => Effect.die(new Error("a defect of the port")),
            tcpReachable: () => Effect.succeed(true),
          }),
        );
        const outcome = yield* runSite({ ...session, fetcher: dying }, yield* semanticsIsPorted);
        expect(outcome.kind).toBe("defect");
      }).pipe(Effect.provide(NodeServices.layer)),
    60_000,
  );

  it.effect(
    "stops before the comparison without SCAN_RECORDINGS_DIR, or for a report path in the repository",
    () =>
      Effect.gen(function* () {
        const missing = yield* command([], {});
        expect(missing).toMatchObject({ _tag: "@isagentready/parity/ParityUsageError" });
        expect(String(Reflect.get(missing, "message"))).toContain("SCAN_RECORDINGS_DIR");
        expect(yield* command([], { SCAN_RECORDINGS_DIR: `${recordings}/none` })).toMatchObject({
          _tag: "@isagentready/parity/ParityUsageError",
        });
        const inside = yield* command(["--out", `${recordings}/report.json`], {
          SCAN_RECORDINGS_DIR: recordings,
        });
        expect(String(Reflect.get(inside, "message"))).toContain("outside the repository");
      }),
    60_000,
  );
});

describe("compareResults", () => {
  it("matches categories by name and checkpoints by id, without key order", () => {
    const elixir = {
      overall_score: 50,
      categories: [
        {
          category: "discovery",
          checkpoints: [{ id: "1.1", status: "pass", observed: { a: 1, b: 2 } }],
        },
      ],
    };
    const port = {
      categories: [
        {
          category: "discovery",
          checkpoints: [{ id: "1.1", observed: { b: 2, a: 1 }, status: "fail" }],
        },
      ],
      overall_score: 51,
    };
    expect(compareResults(elixir, port)).toEqual([
      {
        scope: "checkpoint 1.1",
        id: "1.1",
        field: "status",
        path: "status",
        elixir: "pass",
        port: "fail",
      },
      { scope: "overall_score", id: null, field: "value", path: "", elixir: 50, port: 51 },
    ]);
  });
});
