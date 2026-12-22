/** The scan command on the synthetic recording of the local fixture site, without network access. */
import { fileURLToPath } from "node:url";
import type * as NodeServices from "@effect/platform-node/NodeServices";
import {
  OutboundTransport,
  outboundTransportLayer,
  type TransportOptions,
} from "@isagentready/outbound-transport";
import { ipv4 } from "@isagentready/outbound-transport/ip-address";
import { makeReplay } from "@isagentready/outbound-transport/replay";
import {
  loadRecording,
  type RecordingError,
} from "@isagentready/outbound-transport/replay/recording";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { PlatformError } from "effect/PlatformError";
import { type CliError, Command } from "effect/cli";
import { type ScanCommandError, scanCommand } from "../../src/command.ts";

const fixtureRecording = fileURLToPath(
  new URL("../../../../lib/outbound-transport/test/recordings/fixture-site", import.meta.url),
);

const loopback = ipv4(127, 0, 0, 1);

const withLoopback = (options?: TransportOptions): TransportOptions => ({
  ...options,
  trustedAddresses: [...(options?.trustedAddresses ?? []), loopback],
});

/** The transport of `base`, which accepts the loopback address of the fixture site. */
const replayTransportLayer = (
  base: Layer.Layer<OutboundTransport>,
): Layer.Layer<OutboundTransport> =>
  Layer.effect(
    OutboundTransport,
    Effect.gen(function* () {
      const transport = yield* OutboundTransport;
      return OutboundTransport.of({
        request: (url, method, options) => transport.request(url, method, withLoopback(options)),
        validateUrl: (url, options) => transport.validateUrl(url, withLoopback(options)),
        resolvePublicDestination: (url, options) =>
          transport.resolvePublicDestination(url, withLoopback(options)),
        tcpReachable: (url, options) => transport.tcpReachable(url, withLoopback(options)),
      });
    }),
  ).pipe(Layer.provide(base));

/** Runs `pnpm scan <the fixture site> ...args` on a new replay of the recording. */
export const runFixtureScan = (
  args: ReadonlyArray<string>,
): Effect.Effect<
  void,
  ScanCommandError | PlatformError | CliError.CliError | RecordingError,
  NodeServices.NodeServices
> =>
  Effect.gen(function* () {
    const recording = yield* loadRecording(fixtureRecording);
    const replay = makeReplay(recording, { stall: "interrupt" });
    const transport = replayTransportLayer(
      outboundTransportLayer.pipe(Layer.provide(replay.layer)),
    );
    yield* Command.runWith(scanCommand(transport), { version: "1.0.0" })([
      recording.file.url,
      ...args,
    ]);
  });
