/**
 * The running Docker containers on the test machine. The stack lane runs
 * each scan runner container in the local Docker, so a test can see whether
 * a container still runs.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Str from "effect/String";

/**
 * The ids of the running containers of one host class of this lane, for
 * example `OutboundRunnerHost`. A container name contains the worker name,
 * so the filter on the stage of this lane skips the containers of a lane in
 * another worktree. The egress proxies of the local runtime do not count.
 */
export const runningContainersOf = (host: string): Effect.Effect<ReadonlySet<string>> =>
  Effect.gen(function* () {
    const stage = yield* Config.String("ALCHEMY_TEST_STAGE");
    const prefix = `isagentready-api-${Str.toLowerCase(Str.replaceAll("_", "-")(stage))}-`;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const output = yield* spawner.string(
      ChildProcess.make("docker", ["ps", "--no-trunc", "--format", "{{.ID}} {{.Names}}"]),
    );
    const ids = Arr.flatMap(Str.split(Str.trim(output), "\n"), (line) => {
      const [id, name] = Str.split(line, " ");
      const ours =
        Str.includes(prefix)(name ?? "") &&
        Str.includes(host)(name ?? "") &&
        !Str.includes("proxy")(name ?? "");
      return id === undefined || id === "" || !ours ? [] : [id];
    });
    return new Set(ids);
  }).pipe(Effect.provide(NodeServices.layer), Effect.orDie);

/** The ids of the running scan runner containers of this lane. */
export const runningContainers: Effect.Effect<ReadonlySet<string>> =
  runningContainersOf("ScanRunnerHost");

/**
 * The memory use of the running containers of one host class, in the text
 * of `docker stats` (for example `61.2MiB / 7.6GiB`).
 */
export const containerMemory = (host: string): Effect.Effect<ReadonlyArray<string>> =>
  Effect.gen(function* () {
    const ids = yield* runningContainersOf(host);
    if (ids.size === 0) {
      return [];
    }
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const output = yield* spawner.string(
      ChildProcess.make("docker", ["stats", "--no-stream", "--format", "{{.MemUsage}}", ...ids]),
    );
    return Arr.filter(Str.split(Str.trim(output), "\n"), (line) => line !== "");
  }).pipe(Effect.provide(NodeServices.layer), Effect.orDie);

/** The output of a shell script in one container, for example to read a file of the image. */
export const containerShell = (id: string, script: string): Effect.Effect<string> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    return yield* spawner.string(ChildProcess.make("docker", ["exec", id, "sh", "-c", script]));
  }).pipe(Effect.provide(NodeServices.layer), Effect.orDie);
