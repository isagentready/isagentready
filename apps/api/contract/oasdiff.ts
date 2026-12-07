/**
 * The pinned oasdiff binary. The first run downloads the release archive
 * from GitHub, checks its SHA-256 and unpacks it into
 * `node_modules/.cache/oasdiff/<version>`. `OASDIFF` names another binary.
 */
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const OASDIFF_VERSION = "1.41.0";

/** The SHA-256 of each release archive, from `checksums.txt` of the release. */
const archives: Readonly<Record<string, { readonly name: string; readonly sha256: string }>> = {
  "darwin-arm64": {
    name: `oasdiff_${OASDIFF_VERSION}_darwin_all.tar.gz`,
    sha256: "0452671a98a290ab7c5e49b274fdc77b34c5cdb595b4305cfdb64ae011f7f1ee",
  },
  "darwin-x64": {
    name: `oasdiff_${OASDIFF_VERSION}_darwin_all.tar.gz`,
    sha256: "0452671a98a290ab7c5e49b274fdc77b34c5cdb595b4305cfdb64ae011f7f1ee",
  },
  "linux-x64": {
    name: `oasdiff_${OASDIFF_VERSION}_linux_amd64.tar.gz`,
    sha256: "96365453163118e6503eb71742643d9ee67f91aedbaadd1a1ce9c6213e3b71c7",
  },
  "linux-arm64": {
    name: `oasdiff_${OASDIFF_VERSION}_linux_arm64.tar.gz`,
    sha256: "8d4b8ddd467440885675db918e229ab8db330111c6428eb864e7eb766a7f4071",
  },
};

export class ContractCheckError extends Schema.TaggedError<ContractCheckError>()(
  "@isagentready/api/ContractCheckError",
  { message: Schema.String },
) {}

const fail = (message: string): ContractCheckError => new ContractCheckError({ message });

/** Runs a command and returns its exit code and its standard output. */
export const runCommand = (
  command: string,
  args: ReadonlyArray<string>,
): Effect.Effect<
  { readonly exitCode: number; readonly stdout: string; readonly stderr: string },
  ContractCheckError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(ChildProcess.make(command, args));
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(handle.stdout)),
          Stream.mkString(Stream.decodeText(handle.stderr)),
          handle.exitCode,
        ],
        { concurrency: "unbounded" },
      );
      return { exitCode: Number(exitCode), stdout, stderr };
    }),
  ).pipe(Effect.mapError((error) => fail(`${command}: ${String(error)}`)));

const sha256 = (bytes: Uint8Array): Effect.Effect<string> =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", Uint8Array.from(bytes))).pipe(
    Effect.map((digest) => Hex.encode(new Uint8Array(digest))),
  );

/** Downloads the release archive, checks its SHA-256 and unpacks the binary into `dir`. */
const install = (
  archive: { readonly name: string; readonly sha256: string },
  dir: string,
): Effect.Effect<
  void,
  ContractCheckError,
  | FileSystem.FileSystem
  | Path.Path
  | HttpClient.HttpClient
  | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const url = `https://github.com/oasdiff/oasdiff/releases/download/v${OASDIFF_VERSION}/${archive.name}`;
    const bytes = yield* HttpClient.get(url).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.arrayBuffer),
      Effect.map((buffer) => new Uint8Array(buffer)),
      Effect.mapError((error) => fail(`Download of ${url} failed: ${String(error)}`)),
    );
    const digest = yield* sha256(bytes);
    if (digest !== archive.sha256) {
      return yield* fail(`SHA-256 of ${archive.name} is ${digest}, expected ${archive.sha256}`);
    }
    const tarball = path.join(dir, archive.name);
    yield* Effect.andThen(
      fs.makeDirectory(dir, { recursive: true }),
      fs.writeFile(tarball, bytes),
    ).pipe(Effect.mapError((error) => fail(error.message)));
    const unpacked = yield* runCommand("tar", ["-xzf", tarball, "-C", dir, "oasdiff"]);
    if (unpacked.exitCode !== 0) {
      return yield* fail(`tar failed: ${unpacked.stderr}`);
    }
  });

/** The path of the oasdiff binary. Downloads it on the first run. */
export const oasdiffBinary = (
  root: string,
): Effect.Effect<
  string,
  ContractCheckError,
  | FileSystem.FileSystem
  | Path.Path
  | HttpClient.HttpClient
  | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const configured = yield* Config.option(Config.String("OASDIFF")).pipe(
      Effect.orElseSucceed(() => Option.none()),
    );
    if (Option.isSome(configured)) {
      return configured.value;
    }
    const archive = archives[`${process.platform}-${process.arch}`];
    if (archive === undefined) {
      return yield* fail(
        `No oasdiff release for ${process.platform}-${process.arch}. Set OASDIFF.`,
      );
    }
    const dir = path.join(root, "node_modules", ".cache", "oasdiff", OASDIFF_VERSION);
    const binary = path.join(dir, "oasdiff");
    const present = yield* fs.exists(binary).pipe(Effect.orElseSucceed(() => false));
    return present ? binary : yield* Effect.as(install(archive, dir), binary);
  });
