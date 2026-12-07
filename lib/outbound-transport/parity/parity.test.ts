/**
 * The parity lane: every recorded request of every recording in
 * `OUTBOUND_TRANSPORT_RECORDINGS` must give the same attempts on the port.
 * The lane writes a summary to `OUTBOUND_TRANSPORT_PARITY_REPORT` when the
 * variable is set. The recordings are real scans, so the test names hold no
 * site names.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { compareRecording, type RecordingResult } from "../src/replay/Parity.ts";
import { loadRecording } from "../src/replay/Recording.ts";

const results = await Effect.runPromise(
  Effect.gen(function* () {
    const environment = ConfigProvider.fromEnv();
    const root = yield* Config.String("OUTBOUND_TRANSPORT_RECORDINGS").parse(environment);
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const names = Arr.sort(yield* fs.readDirectory(root), (left: string, right: string) =>
      left < right ? -1 : left > right ? 1 : 0,
    );
    const directories = yield* Effect.filter(names, (name) =>
      fs.exists(path.join(root, name, "recording.json")).pipe(Effect.orElseSucceed(() => false)),
    );
    const compared = yield* Effect.forEach(directories, (name) =>
      Effect.flatMap(loadRecording(path.join(root, name)), compareRecording),
    );
    const report = yield* Config.option(Config.String("OUTBOUND_TRANSPORT_PARITY_REPORT")).parse(
      environment,
    );
    if (Option.isSome(report)) {
      yield* fs.writeFileString(
        report.value,
        yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(compared),
      );
    }
    return compared;
  }).pipe(Effect.provide(NodeServices.layer)),
);

const requests = Arr.flatMap(results, (result: RecordingResult) => result.requests);
const unmatched = Arr.filter(requests, (request) => request.optionSet === null);

describe("the parity lane", () => {
  it("found recordings", () => {
    expect(results.length).toBeGreaterThan(0);
  });

  it("every recorded request gives the recorded attempts on the port", () => {
    const summary = {
      recordings: results.length,
      requests: requests.length,
      attempts: Arr.reduce(requests, 0, (sum, request) => sum + request.recordedAttempts),
      unmatched: unmatched.length,
    };
    expect({ ...summary, unmatched: Arr.map(unmatched, (request) => request.differences) }).toEqual(
      { ...summary, unmatched: [] },
    );
  });
});
