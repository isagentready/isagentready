/**
 * The checks after a deploy, with a stand-in `alchemy` first on the PATH and a stand-in Website
 * Worker on a free port. The tests of the health check run on the live clock: the retry waits.
 */
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { DEFAULT_STACK } from "../src/check.ts";
import {
  checkShippedBundle,
  resolveTarget,
  verifyDeploy,
  type VerifyOptions,
} from "../src/verify.ts";
import { alchemyStandIn, DEGRADED, OK, STALLED, website, type Answer } from "./support/standIns.ts";

const ATTEMPTS = 3;

/** The start of a deploy, and file times before and after it. */
const STARTED_AT = DateTime.makeUnsafe("2026-12-07T10:00:00Z");
const BEFORE = DateTime.makeUnsafe("2026-12-07T09:00:00Z");
const AFTER = DateTime.makeUnsafe("2026-12-07T10:01:00Z");

/** The message of a failed effect, or null when it succeeds. */
const failure = <A, E extends { readonly message: string }, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<string | null, never, R> =>
  Effect.match(effect, { onFailure: (error) => error.message, onSuccess: () => null });

/** Runs the checks of a deploy to `stage` against a Website Worker with these answers. */
const verifyAgainst = (
  answers: readonly [Answer, ...Array<Answer>],
  selection: {
    readonly stack?: string;
    readonly profile?: string;
    readonly config?: string;
  } = {},
) =>
  Effect.gen(function* () {
    const stack = selection.stack ?? DEFAULT_STACK;
    const site = yield* website(answers);
    const standIn = yield* alchemyStandIn(site.url, {}, `${stack}/verify-test/output`);
    const options: VerifyOptions = {
      attempts: ATTEMPTS,
      spacing: "10 millis",
      alchemy: `${standIn.bin}/alchemy`,
      requestTimeout: "300 millis",
    };
    const error = yield* failure(
      verifyDeploy(
        {
          stack,
          stage: "verify-test",
          profile: selection.profile ?? null,
          config: selection.config ?? null,
        },
        STARTED_AT,
        options,
      ),
    );
    const fs = yield* FileSystem.FileSystem;
    const calls = Str.trim(yield* fs.readFileString(standIn.calls));
    // The URL of the Website Worker holds the stack name and the stage, so no message prints it.
    expect(error ?? "").not.toContain(site.url);
    expect(error ?? "").not.toContain("verify-test");
    return { error, calls, paths: site.paths };
  });

describe("verifyDeploy", () => {
  it.live("reads the stack outputs of the resolved stack with the config of the deploy", () =>
    Effect.gen(function* () {
      const result = yield* verifyAgainst([OK], { stack: "demo", config: "alternate.ts" });
      expect(result.error).toBeNull();
      expect(result.calls).toBe("state read demo/verify-test/output --config=alternate.ts");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("counts an answer that does not end in time as a failed attempt", () =>
    Effect.gen(function* () {
      const result = yield* verifyAgainst([STALLED]);
      expect(result.error).toContain("gave no full answer within");
      expect(result.paths).toHaveLength(ATTEMPTS);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("goes to the next attempt after a stalled answer", () =>
    Effect.gen(function* () {
      const result = yield* verifyAgainst([STALLED, OK]);
      expect(result.error).toBeNull();
      expect(result.paths).toHaveLength(2);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("refuses a redirect: the answer must come from the URL of the stage", () =>
    Effect.gen(function* () {
      const elsewhere = yield* website([OK]);
      const result = yield* verifyAgainst([
        { status: 302, body: "", location: `${elsewhere.url}/health/detailed` },
      ]);
      expect(result.error).toContain("/health/detailed of the Website Worker gave 302");
      expect(elsewhere.paths).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("reads the stack outputs with the profile of the deploy", () =>
    Effect.gen(function* () {
      const result = yield* verifyAgainst([OK], { profile: "alternate" });
      expect(result.error).toBeNull();
      expect(result.calls).toBe("state read isagentready/verify-test/output --profile=alternate");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("passes when /health/detailed gives 200 with the status ok", () =>
    Effect.gen(function* () {
      const result = yield* verifyAgainst([OK]);
      expect(result.error).toBeNull();
      expect(result.calls).toBe("state read isagentready/verify-test/output");
      expect(result.paths).toEqual(["/health/detailed"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("requests again while the new version is not on each edge yet", () =>
    Effect.gen(function* () {
      const result = yield* verifyAgainst([DEGRADED, DEGRADED, OK]);
      expect(result.error).toBeNull();
      expect(result.paths).toHaveLength(3);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("fails when the API Worker does not answer after each attempt", () =>
    Effect.gen(function* () {
      const result = yield* verifyAgainst([DEGRADED]);
      expect(result.error).toContain("the API Worker does not answer");
      expect(result.error).toContain('gave 503: {"status":"degraded"}');
      expect(result.paths).toHaveLength(ATTEMPTS);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("fails on a 200 without the status ok", () =>
    Effect.gen(function* () {
      const result = yield* verifyAgainst([{ status: 200, body: "Worker threw exception" }]);
      expect(result.error).toContain("gave 200: Worker threw exception");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

/** Writes `files` into a new folder and gives each file the modification time `mtime`. */
const bundleFolder = (files: Record<string, string>, time: DateTime.Utc) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-bundle-" });
    for (const [name, source] of Rec.toEntries(files)) {
      yield* fs.writeFileString(path.join(directory, name), source);
      // Node reads a number as seconds since the epoch.
      const seconds = DateTime.toEpochMillis(time) / 1000;
      yield* fs.utimes(path.join(directory, name), seconds, seconds);
    }
    return directory;
  });

const SPLIT = {
  "worker.js": "const r=()=>import(`./ApiRuntime-Cq8zrdT9.js`);",
  "ApiRuntime-Cq8zrdT9.js": "export const apiRuntime=1;",
  "worker.js.map": "{}",
};
const INLINED = { "worker.js": "const apiRuntime=1;" };
const INLINED_INDEX = { "index.js": "const apiRuntime=1;", "index.js.map": "{}" };
const SPLIT_MJS = {
  "worker.mjs": "const r=()=>import(`./ApiRuntime-Cq8zrdT9.mjs`);",
  "ApiRuntime-Cq8zrdT9.mjs": "export const apiRuntime=1;",
};
const INLINED_MJS = { "worker.mjs": "const apiRuntime=1;", "worker.mjs.map": "{}" };
const UNKNOWN = { "worker.bin": "binary" };

describe("checkShippedBundle", () => {
  it.effect("accepts a new bundle that loads the init with a dynamic import", () =>
    Effect.gen(function* () {
      const directory = yield* bundleFolder(SPLIT, AFTER);
      expect(yield* failure(checkShippedBundle(directory, STARTED_AT))).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses a new bundle with the init in the start", () =>
    Effect.gen(function* () {
      const directory = yield* bundleFolder(INLINED, AFTER);
      expect(yield* failure(checkShippedBundle(directory, STARTED_AT))).toContain(
        "has no init chunk",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("skips a bundle from before the deploy: Alchemy built no new one", () =>
    Effect.gen(function* () {
      const directory = yield* bundleFolder(INLINED, BEFORE);
      expect(yield* failure(checkShippedBundle(directory, STARTED_AT))).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses a folder with JavaScript files but without worker.js", () =>
    Effect.gen(function* () {
      const directory = yield* bundleFolder(INLINED_INDEX, AFTER);
      expect(yield* failure(checkShippedBundle(directory, STARTED_AT))).toContain(
        "has no worker.js",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses an old folder without worker.js too: the entry has a new name", () =>
    Effect.gen(function* () {
      const directory = yield* bundleFolder(INLINED_INDEX, BEFORE);
      expect(yield* failure(checkShippedBundle(directory, STARTED_AT))).toContain(
        "has no worker.js",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("checks an entry with the .mjs extension", () =>
    Effect.gen(function* () {
      const split = yield* bundleFolder(SPLIT_MJS, AFTER);
      expect(yield* failure(checkShippedBundle(split, STARTED_AT))).toBeNull();
      const inlined = yield* bundleFolder(INLINED_MJS, AFTER);
      expect(yield* failure(checkShippedBundle(inlined, STARTED_AT))).toContain(
        "has no init chunk",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses a folder with files but without a JavaScript module", () =>
    Effect.gen(function* () {
      const directory = yield* bundleFolder(UNKNOWN, AFTER);
      expect(yield* failure(checkShippedBundle(directory, STARTED_AT))).toContain(
        "has no worker.js",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("fails when the folder cannot be read: only a missing folder is skipped", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* bundleFolder(INLINED, AFTER);
      yield* Effect.acquireRelease(fs.chmod(directory, 0o111), () =>
        Effect.orDie(fs.chmod(directory, 0o755)),
      );
      expect(yield* failure(checkShippedBundle(directory, STARTED_AT))).toContain(
        "PermissionDenied",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "prints a skip with fixed text: the folder name holds the stack name of the config",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-bundle-" });
        const lines: Array<unknown> = [];
        const capture: Console.Console = {
          ...globalThis.console,
          log: (...args) => lines.push(...args),
        };
        const error = yield* failure(
          checkShippedBundle(`${directory}/ConfigMark-pr-12-Api`, STARTED_AT),
        ).pipe(Effect.provideService(Console.Console, capture));
        expect(error).toBeNull();
        expect(lines).toEqual([
          "API bundle check: this deploy built no new API bundle, so the check is skipped.",
        ]);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("skips a missing folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-bundle-" });
      expect(yield* failure(checkShippedBundle(`${directory}/absent`, STARTED_AT))).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("resolveTarget", () => {
  it.effect("uses DEFAULT_STACK when no alternate config is given", () =>
    Effect.gen(function* () {
      const resolved = yield* resolveTarget({ stage: "preview", profile: null, config: null });
      expect(resolved).toEqual({
        stack: DEFAULT_STACK,
        stage: "preview",
        profile: null,
        config: null,
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("reads the stack name from an alternate config file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-resolve-" });
      const file = `${directory}/alternate.mjs`;
      yield* fs.writeFileString(
        file,
        'import { Stack } from "alchemy";\nexport default Stack("demo", {}, null);\n',
      );
      const resolved = yield* resolveTarget({ stage: "review", profile: null, config: file });
      expect(resolved.stack).toBe("demo");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("resolves the config path lexically like Alchemy before reading", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-resolve-link-" });
      yield* fs.makeDirectory(`${directory}/sub/dir`, { recursive: true });
      yield* fs.writeFileString(
        `${directory}/alt.mjs`,
        'import { Stack } from "alchemy";\nexport default Stack("lexical", {}, eff);\n',
      );
      yield* fs.writeFileString(
        `${directory}/sub/alt.mjs`,
        'import { Stack } from "alchemy";\nexport default Stack("physical", {}, eff);\n',
      );
      yield* fs.symlink(`${directory}/sub/dir`, `${directory}/link`);
      const resolved = yield* resolveTarget({
        stage: "review",
        profile: null,
        config: `${directory}/link/../alt.mjs`,
      });
      expect(resolved.stack).toBe("lexical");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("matches DEFAULT_STACK for alchemy.run.ts of this repository", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = fileURLToPath(new URL("../../..", import.meta.url));
      const resolved = yield* resolveTarget({
        stage: "preview",
        profile: null,
        config: path.join(root, "alchemy.run.ts"),
      });
      expect(resolved.stack).toBe(DEFAULT_STACK);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
