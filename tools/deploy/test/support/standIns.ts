/**
 * Stand-ins for the checks after a deploy: a Website Worker that answers `/health/detailed`, and
 * an `alchemy` command that records each call and prints the stack outputs on `state read`.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import type * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { createServer, type Server, type Socket } from "node:net";

/** One answer of the stand-in Website Worker. */
export interface Answer {
  readonly status: number;
  readonly body: string;
  /** The `location` header of a redirect. */
  readonly location?: string;
  /** Sends the head and one byte of the body, then keeps the connection open. */
  readonly stall?: true;
}

export const OK: Answer = { status: 200, body: '{"status":"ok"}' };
export const DEGRADED: Answer = { status: 503, body: '{"status":"degraded"}' };
export const STALLED: Answer = { ...OK, stall: true };

/** A running stand-in Website Worker. `paths` holds the path of each request. */
interface Website {
  readonly url: string;
  readonly paths: ReadonlyArray<string>;
}

/** The HTTP/1.1 text of an answer. The server closes the connection after it. */
const responseText = (answer: Answer): string => {
  const length = new TextEncoder().encode(answer.body).length;
  const location = answer.location === undefined ? "" : `location: ${answer.location}\r\n`;
  return `HTTP/1.1 ${answer.status} Status\r\n${location}content-type: application/json\r\ncontent-length: ${length}\r\nconnection: close\r\n\r\n${answer.body}`;
};

/**
 * A Website Worker on a free port. Request `n` gets answer `n`. After the last answer, each
 * request gets the last answer again.
 */
export const website = (
  answers: readonly [Answer, ...Array<Answer>],
): Effect.Effect<Website, never, Scope.Scope> => {
  const paths: Array<string> = [];
  const sockets = new Set<Socket>();
  return Effect.acquireRelease(
    Effect.callback<{ readonly server: Server; readonly url: string }>((resume) => {
      const server = createServer((socket: Socket) => {
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
        let text = "";
        socket.on("error", () => socket.destroy());
        socket.on("data", (chunk: Uint8Array) => {
          text += new TextDecoder().decode(chunk);
          if (!Str.includes("\r\n\r\n")(text)) {
            return;
          }
          const answer = answers[Math.min(paths.length, answers.length - 1)] ?? answers[0];
          paths.push(/^\S+ (\S+)/.exec(text)?.[1] ?? "");
          const response = responseText(answer);
          if (answer.stall === true) {
            socket.write(Str.slice(0, response.length - answer.body.length + 1)(response));
            return;
          }
          socket.end(response);
        });
      });
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        const port = typeof address === "object" && address !== null ? address.port : 0;
        resume(Effect.succeed({ server, url: `http://127.0.0.1:${port}` }));
      });
    }),
    ({ server }) =>
      Effect.callback<void>((resume) => {
        server.close(() => resume(Effect.void));
        for (const socket of sockets) {
          socket.destroy();
        }
      }),
  ).pipe(Effect.map(({ url }) => ({ url, paths })));
};

/** A folder with a stand-in `alchemy` and `fallow`, and the files where they record their calls. */
interface AlchemyStandIn {
  readonly bin: string;
  readonly calls: string;
  readonly fallowCalls: string;
}

/**
 * Writes a stand-in `alchemy` into a new temporary folder. Each call appends its arguments to
 * `calls`. `state read` prints a log line and then the stack outputs with `websiteUrl`, as the
 * Alchemy CLI does. When `outputPath` is set, `state read` prints the stack outputs only for that
 * exact path, and prints `null` for each other path. The folder also holds a stand-in `fallow`
 * that appends each argument of each call as one line to `fallowCalls`. `exitCodes` sets the exit
 * code of `alchemy deploy` and of `fallow` (default 0).
 */
export const alchemyStandIn = (
  websiteUrl: string,
  exitCodes: { readonly deploy?: number; readonly fallow?: number } = {},
  outputPath?: string,
): Effect.Effect<
  AlchemyStandIn,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | Scope.Scope
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bin = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-stand-in-" });
    const calls = path.join(bin, "calls");
    const script = path.join(bin, "alchemy");
    const stateReadBody =
      outputPath === undefined
        ? [
            "  echo '{'",
            `  echo '  "apiUrl": "http://127.0.0.1:1",'`,
            `  echo '  "websiteUrl": "${websiteUrl}"'`,
            "  echo '}'",
          ]
        : [
            `  if [ "$2" = "read" ] && [ "$3" = "${outputPath}" ]; then`,
            "    echo '{'",
            `    echo '  "apiUrl": "http://127.0.0.1:1",'`,
            `    echo '  "websiteUrl": "${websiteUrl}"'`,
            "    echo '}'",
            "  else",
            "    echo 'null'",
            "  fi",
          ];
    yield* fs.writeFileString(
      script,
      Arr.join(
        [
          "#!/bin/sh",
          `echo "$@" >> "${calls}"`,
          'if [ "$1" = "state" ]; then',
          '  echo "[00:00:00.000] WARN: a notice of the Alchemy CLI"',
          ...stateReadBody,
          "fi",
          `if [ "$1" = "deploy" ]; then exit ${exitCodes.deploy ?? 0}; fi`,
          "",
        ],
        "\n",
      ),
    );
    yield* fs.chmod(script, 0o755);
    const fallowCalls = path.join(bin, "fallow-calls");
    const fallow = path.join(bin, "fallow");
    yield* fs.writeFileString(
      fallow,
      `#!/bin/sh\nfor arg in "$@"; do echo "$arg" >> "${fallowCalls}"; done\nexit ${exitCodes.fallow ?? 0}\n`,
    );
    yield* fs.chmod(fallow, 0o755);
    return { bin, calls, fallowCalls };
  });
