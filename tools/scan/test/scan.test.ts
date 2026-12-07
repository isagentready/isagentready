/**
 * `pnpm scan` without network access: the summary of a scan of the
 * synthetic fixture recording, and the refusal of a private address.
 */
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ipv4 } from "@isagentready/outbound-transport/ip-address";
import { Nondeterminism } from "@isagentready/scanner/nondeterminism";
import { scan } from "@isagentready/scanner/scanner";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { Command } from "effect/cli";
import { replaySession } from "../../parity/src/replay.ts";
import { nodeScanCommand } from "../src/command.ts";
import { summaryLines } from "../src/summary.ts";

const recording = fileURLToPath(
  new URL("../../../lib/outbound-transport/test/recordings/fixture-site", import.meta.url),
);

describe("pnpm scan", () => {
  it.effect(
    "prints the summary of the Mix task",
    () =>
      Effect.gen(function* () {
        const session = yield* replaySession(recording, {
          trustedAddresses: [ipv4(127, 0, 0, 1)],
          maxBodySize: 50_000,
        });
        const result = yield* scan(session.url, {
          methodologyVersion: session.methodologyVersion,
        }).pipe(
          Effect.provide(session.fetcher),
          Effect.provideService(Nondeterminism, session.nondeterminism),
        );
        const lines = summaryLines(result);
        expect(lines[0]).toBe(`Overall: ${result.overall_score} (${result.letter_grade})`);
        const first = result.categories[0];
        expect(lines).toContain(
          `Category ${String(first?.category)}: ${Math.round(Number(first?.percentage))}% (${String(first?.letter_grade ?? "")})`,
        );
        const failing = Arr.filter(lines, (line) =>
          /^\d+\.\d+ .* (fail|partial) \d+\/\d+$/.test(line),
        );
        expect(failing.length).toBeGreaterThan(0);
        expect(Arr.some(lines, (line) => / pass \d+\/\d+$/.test(line))).toBe(false);
      }).pipe(Effect.provide(NodeServices.layer)),
    60_000,
  );

  it.effect("prints the headline categories and profiles of the current methodology", () =>
    Effect.gen(function* () {
      const session = yield* replaySession(recording, {
        trustedAddresses: [ipv4(127, 0, 0, 1)],
        maxBodySize: 50_000,
      });
      const result = yield* scan(session.url).pipe(
        Effect.provide(session.fetcher),
        Effect.provideService(Nondeterminism, session.nondeterminism),
      );
      const lines = summaryLines(result);
      expect(lines).toContainEqual(
        expect.stringMatching(/^Category access_discovery: \d+% \([A-F]\)$/),
      );
      expect(lines).toContainEqual(expect.stringMatching(/^Profile ai_search_visibility: \d+$/));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses a private or loopback address before the scan", () =>
    Effect.gen(function* () {
      for (const url of ["http://127.0.0.1/", "http://10.0.0.1/", "http://[::1]/"]) {
        const failure = yield* Command.runWith(nodeScanCommand, { version: "1.0.0" })([url]).pipe(
          Effect.flip,
        );
        expect(failure).toMatchObject({
          _tag: "@isagentready/scan-tool/ScanCommandError",
          message: "Cannot scan local or private addresses",
        });
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
