/**
 * The scan recordings of the commands of this package: the list of the
 * recordings, the replay flags, and the path of a report, which must be
 * outside the repository.
 */
import { ipv4 } from "@isagentready/outbound-transport/ip-address";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { Flag } from "effect/cli";
import type { ReplayOptions } from "./replay.ts";

/** A stop of the command before it compares: a missing input or a refused output path. */
export class ParityUsageError extends Schema.TaggedError<ParityUsageError>()(
  "@isagentready/parity/ParityUsageError",
  { message: Schema.String },
) {}

const loopback = ipv4(127, 0, 0, 1);

export const encodeReport = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const repositoryRoot = new URL("../../..", import.meta.url).pathname;

/** The flags for a recording that does not have the defaults of a public site. */
export const replayFlags = {
  trustLoopback: Flag.Boolean("trust-loopback").pipe(
    Flag.withDescription(
      "Accept 127.0.0.1: only for the synthetic recordings of a local fixture site.",
    ),
    Flag.withDefault(false),
  ),
  maxBodySize: Flag.Int("max-body-size").pipe(
    Flag.withDescription("The body limit of the recorded scan, when it was not the default."),
    Flag.optional,
  ),
};

export const replayOptions = (flags: {
  readonly trustLoopback: boolean;
  readonly maxBodySize: Option.Option<number>;
}): ReplayOptions => ({
  trustedAddresses: flags.trustLoopback ? [loopback] : [],
  ...Option.match(flags.maxBodySize, {
    onNone: () => ({}),
    onSome: (maxBodySize) => ({ maxBodySize }),
  }),
});

/** The recording directories, in name order. */
export const listSites = (
  root: string,
): Effect.Effect<ReadonlyArray<string>, PlatformError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const names = Arr.sort(yield* fs.readDirectory(root), (left: string, right: string) =>
      left < right ? -1 : left > right ? 1 : 0,
    );
    return yield* Effect.filter(names, (name) =>
      fs.exists(path.join(root, name, "recording.json")).pipe(Effect.orElseSucceed(() => false)),
    );
  });

/** The report path. A path inside the repository is refused: the report holds site data. */
export const reportPath = (
  out: Option.Option<string>,
  name: string,
): Effect.Effect<string, ParityUsageError | PlatformError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const target = path.resolve(
      Option.isSome(out)
        ? out.value
        : path.join(yield* fs.makeTempDirectory({ prefix: `${name}-` }), "report.json"),
    );
    const root = path.resolve(repositoryRoot);
    return Str.startsWith(target, `${root}${path.sep}`)
      ? yield* new ParityUsageError({
          message: "The report holds site data. Write it outside the repository.",
        })
      : target;
  });
