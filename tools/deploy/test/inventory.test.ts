/**
 * The inventory scope (`inventory.ts`): the files of the runner bundles, and the globs that
 * exclude every other tracked file from `fallow coverage upload-inventory`.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { parseSync } from "oxc-parser";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { fileURLToPath } from "node:url";
import { excludeGlobs, inventoryScope, trackedPaths } from "../src/inventory.ts";
import { DeployError } from "../src/plan.ts";

/** A repository in memory: each path with its text. */
const repository = (files: Record<string, string>) => ({
  tracked: { files: Record.keys(files), submodules: new Set<string>() },
  read: (path: string): Effect.Effect<string, DeployError> => {
    const text = files[path];
    return text === undefined
      ? Effect.fail(new DeployError({ message: `no file ${path}` }))
      : Effect.succeed(text);
  },
});

/** A `package.json` text with a name and the JSON text of its exports. */
const manifest = (name: string, exports: string): string =>
  `{"name": "${name}", "exports": ${exports}}`;

const BASE: Record<string, string> = {
  "alchemy.run.ts": Arr.join(
    [
      'import * as Alchemy from "alchemy";',
      'import Api from "./apps/api/src/worker.ts";',
      'import ScanRunnerLive from "./apps/scan-runner/src/runtime.ts";',
    ],
    "\n",
  ),
  "README.md": "# Repository",
  "apps/api/package.json": manifest("@isagentready/api", '{".": "./src/worker.ts"}'),
  "apps/api/src/worker.ts": "export default () => 1;",
  "apps/scan-runner/package.json": manifest(
    "@isagentready/scan-runner",
    '{"./runtime": "./src/runtime.ts"}',
  ),
  "apps/scan-runner/src/runtime.ts": Arr.join(
    [
      'import { scan } from "@isagentready/scanner/scanner";',
      'import type { Shape } from "./types.ts";',
      'import { type Other } from "./other.ts";',
      'import type { Story } from "./example.stories.ts";',
      'import { story } from "./example.stories.ts";',
      'export { type Inline } from "./inline.ts";',
      'const required = require("./required.ts");',
      'import "./fixtures/env.ts";',
      'import * as Effect from "effect/Effect";',
      'import { readFile } from "node:fs";',
      'export { helper } from "./helper.ts";',
      'export type { Kind } from "./kind.ts";',
      'export const load = () => import("@isagentready/tools/target");',
    ],
    "\n",
  ),
  "apps/scan-runner/src/types.ts": "export type Shape = string;",
  "apps/scan-runner/src/other.ts": "export type Other = number;",
  "apps/scan-runner/src/kind.ts": "export type Kind = number;",
  "apps/scan-runner/src/inline.ts": "export type Inline = number;",
  "apps/scan-runner/src/required.ts": "export const required = () => 1;",
  "apps/scan-runner/src/example.stories.ts": "export const story = () => 1;",
  "apps/scan-runner/src/helper.ts": "export const helper = () => 1;",
  "apps/scan-runner/src/fixtures/env.ts": "export const env = () => 1;",
  "apps/scan-runner/test/runtime.test.ts": 'import "../src/runtime.ts";',
  "packages/scanner/package.json": manifest("@isagentready/scanner", '{"./*": "./src/*.ts"}'),
  "packages/scanner/src/scanner.ts": 'export { parse } from "./html/parse.ts";',
  "packages/scanner/src/html/parse.ts": "export const parse = () => 1;",
  "packages/scanner/src/unused.ts": "export const unused = () => 1;",
  "packages/scanner/test/scanner.test.ts": 'import "../src/scanner.ts";',
  "packages/tools/package.json": manifest(
    "@isagentready/tools",
    '{"./target": {"types": "./src/Target.d.ts", "node": "./src/Target.ts", "default": "./src/Web.ts"}}',
  ),
  "packages/tools/src/Target.ts": "export const target = () => 1;",
  "packages/tools/src/Web.ts": "export const web = () => 1;",
  "packages/db/package.json": manifest("@isagentready/db", '"./src/db.ts"'),
  "packages/db/src/db.ts": "export const db = () => 1;",
};

/** The message of a failed scope. */
const scopeFailure = (files: Record<string, string>): string => {
  const { tracked, read } = repository(files);
  return Effect.runSync(
    Effect.match(inventoryScope(tracked, read, parseSync), {
      onFailure: (error) => error.message,
      onSuccess: () => "no failure",
    }),
  );
};

describe("inventoryScope", () => {
  it("keeps the runner and API Worker modules and their workspace imports, without tests, stories and fixtures", () => {
    const { tracked, read } = repository(BASE);
    const scope = Effect.runSync(inventoryScope(tracked, read, parseSync));
    expect(scope.files).toEqual([
      "apps/api/src/worker.ts",
      "apps/scan-runner/src/helper.ts",
      "apps/scan-runner/src/other.ts",
      "apps/scan-runner/src/required.ts",
      "apps/scan-runner/src/runtime.ts",
      "packages/scanner/src/html/parse.ts",
      "packages/scanner/src/scanner.ts",
      "packages/tools/src/Target.ts",
    ]);
    expect(scope.excludes).toEqual([
      "README.md",
      "alchemy.run.ts",
      "apps/api/package.json",
      "apps/scan-runner/package.json",
      "apps/scan-runner/src/example.stories.ts",
      "apps/scan-runner/src/fixtures/**",
      "apps/scan-runner/src/inline.ts",
      "apps/scan-runner/src/kind.ts",
      "apps/scan-runner/src/types.ts",
      "apps/scan-runner/test/**",
      "packages/db/**",
      "packages/scanner/package.json",
      "packages/scanner/src/unused.ts",
      "packages/scanner/test/**",
      "packages/tools/package.json",
      "packages/tools/src/Web.ts",
    ]);
  });

  it("skips git-ignored generated modules and static JSON data imported from covered sources", () => {
    const { tracked, read } = repository({
      ...BASE,
      "apps/api/src/worker.ts": Arr.join(
        [
          'import "../../../packages/rendering/src/font-data.ts";',
          'import "../../../packages/mcp-app/src/views.json";',
          'import "../../../packages/i18n/src/paraglide/messages.js";',
          'import data from "./data.json";',
          "export default data;",
        ],
        "\n",
      ),
      "apps/api/src/data.json": '{"ok": true}',
    });
    const scope = Effect.runSync(inventoryScope(tracked, read, parseSync));
    expect(scope.files).toContain("apps/api/src/worker.ts");
    expect(scope.files).not.toContain("packages/rendering/src/font-data.ts");
    expect(scope.files).not.toContain("packages/mcp-app/src/views.json");
    expect(scope.files).not.toContain("apps/api/src/data.json");
  });

  it("resolves the conditions of a package root in the object order of Node", () => {
    const { tracked, read } = repository({
      ...BASE,
      "apps/scan-runner/src/helper.ts": 'import "@isagentready/db";',
      "packages/db/package.json": manifest(
        "@isagentready/db",
        '{"types": "./src/db.d.ts", "node": "./src/db.ts", "default": "./src/web.ts"}',
      ),
      "packages/db/src/web.ts": "export const web = () => 1;",
    });
    const scope = Effect.runSync(inventoryScope(tracked, read, parseSync));
    expect(scope.files).toContain("packages/db/src/db.ts");
    expect(scope.files).not.toContain("packages/db/src/web.ts");
  });

  it("resolves a require call with the require condition", () => {
    const { tracked, read } = repository({
      ...BASE,
      "apps/scan-runner/src/helper.ts": 'export const dual = require("@isagentready/db");',
      "packages/db/package.json": manifest(
        "@isagentready/db",
        '{".": {"import": "./src/esm.ts", "require": "./src/db.ts"}}',
      ),
      "packages/db/src/esm.ts": "export const esm = () => 1;",
    });
    const scope = Effect.runSync(inventoryScope(tracked, read, parseSync));
    expect(scope.files).toContain("packages/db/src/db.ts");
    expect(scope.files).not.toContain("packages/db/src/esm.ts");
  });

  it("tries the next condition when a nested condition gives no target", () => {
    const { tracked, read } = repository({
      ...BASE,
      "apps/scan-runner/src/helper.ts": 'import "@isagentready/db";',
      "packages/db/package.json": manifest(
        "@isagentready/db",
        '{".": {"node": {"browser": "./src/web.ts"}, "default": "./src/db.ts"}}',
      ),
      "packages/db/src/web.ts": "export const web = () => 1;",
    });
    const scope = Effect.runSync(inventoryScope(tracked, read, parseSync));
    expect(scope.files).toContain("packages/db/src/db.ts");
    expect(scope.files).not.toContain("packages/db/src/web.ts");
  });

  it("skips a require call of an expression, such as a callback with the name require", () => {
    expect(
      scopeFailure({
        ...BASE,
        "apps/scan-runner/src/helper.ts":
          "export const helper = (require: (s: string) => string, value: string) => require(value);",
      }),
    ).toBe("no failure");
  });

  it("reads a type statement with comments", () => {
    const { tracked, read } = repository({
      ...BASE,
      "apps/scan-runner/src/helper.ts": Arr.join(
        [
          'import /* shared */ type { Kind } from "./kind.ts";',
          'import type /* default binding */ from "./types.ts";',
          "export { type as picked };",
        ],
        "\n",
      ),
    });
    const scope = Effect.runSync(inventoryScope(tracked, read, parseSync));
    expect(scope.files).not.toContain("apps/scan-runner/src/kind.ts");
    expect(scope.files).toContain("apps/scan-runner/src/types.ts");
  });

  it("fails on a relative import without a tracked file", () => {
    expect(
      scopeFailure({ ...BASE, "apps/scan-runner/src/helper.ts": 'import "./missing.ts";' }),
    ).toBe("A module of the inventory scope imports a module without a tracked file.");
  });

  it("fails on a workspace import that the exports do not name", () => {
    expect(
      scopeFailure({
        ...BASE,
        "apps/scan-runner/src/helper.ts": 'import "@isagentready/tools/x";',
      }),
    ).toBe("A module of the inventory scope imports a module without a tracked file.");
  });

  it("fails with fixed text on a covered module that does not parse", () => {
    expect(scopeFailure({ ...BASE, "apps/scan-runner/src/helper.ts": "export const = ;" })).toBe(
      "A module of the inventory scope does not parse, so the inventory scope is unknown.",
    );
  });

  it("fails on a dynamic import of an expression", () => {
    expect(
      scopeFailure({
        ...BASE,
        "apps/scan-runner/src/helper.ts": "export const load = (name) => import(name);",
      }),
    ).toBe("A module of the inventory scope has a dynamic import that the scope cannot follow.");
  });

  it("fails when the stack imports no covered module", () => {
    expect(scopeFailure({ ...BASE, "alchemy.run.ts": 'import * as Alchemy from "alchemy";' })).toBe(
      "alchemy.run.ts imports no covered module below apps/scan-runner/src/ or apps/api/src/worker.ts.",
    );
  });

  it("excludes deploy-time-only apps/api modules such as ReplayDocuments.ts and workerCoverage.ts", () => {
    const { tracked, read } = repository({
      ...BASE,
      "alchemy.run.ts": Arr.join(
        [
          'import "./apps/api/src/ReplayDocuments.ts";',
          'import "./apps/api/src/worker.ts";',
          'import "./apps/scan-runner/src/runtime.ts";',
        ],
        "\n",
      ),
      "apps/api/src/ReplayDocuments.ts": "export const replayDocuments = () => 1;",
      "apps/api/src/config/workerCoverage.ts": "export const workerCoverageBuild = () => ({});",
      "apps/api/src/worker.ts": 'export const load = () => import("./config/workerCoverage.ts");',
    });
    const scope = Effect.runSync(inventoryScope(tracked, read, parseSync));
    expect(scope.files).toContain("apps/api/src/worker.ts");
    expect(scope.files).not.toContain("apps/api/src/ReplayDocuments.ts");
    expect(scope.files).not.toContain("apps/api/src/config/workerCoverage.ts");
  });
});

describe("excludeGlobs", () => {
  it("escapes the glob characters of a path, but not an exclamation mark", () => {
    expect(
      excludeGlobs(["src/keep.ts", "src/[id]{a}*.ts", "src/pa!nic.ts", "x?/y.ts"], ["src/keep.ts"]),
    ).toEqual(["src/[[]id[]][{]a[}][*].ts", "src/pa!nic.ts", "x[?]/**"]);
  });

  it("excludes the files of a Git submodule in a folder with a kept file", () => {
    expect(
      excludeGlobs(["src/keep.ts", "src/contracts"], ["src/keep.ts"], new Set(["src/contracts"])),
    ).toEqual(["src/contracts/**"]);
  });
});

describe("trackedPaths", () => {
  it("reads the paths and the submodules of git ls-files --stage -z", () => {
    const output = Arr.join(
      [
        "100644 1111111111111111111111111111111111111111 0\tsrc/a b.ts",
        "160000 2222222222222222222222222222222222222222 0\tcontracts",
        "",
      ],
      "\0",
    );
    const tracked = trackedPaths(output);
    expect(tracked.files).toEqual(["src/a b.ts", "contracts"]);
    expect([...tracked.submodules]).toEqual(["contracts"]);
  });
});

/** The output of `git` in the repository of this test. */
const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.flatMap(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
    spawner.string(ChildProcess.make("git", [...args], { cwd })),
  );

describe("inventoryScope of this repository", () => {
  it.effect(
    "holds the runner, API Worker and scanner sources, and no test, web Worker or tool file",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = fileURLToPath(new URL("../../..", import.meta.url));
        const tracked = trackedPaths(yield* git(root, ["ls-files", "--stage", "-z"]));
        const scope = yield* inventoryScope(
          tracked,
          (file) =>
            fs
              .readFileString(path.join(root, file))
              .pipe(Effect.mapError(() => new DeployError({ message: `cannot read ${file}` }))),
          parseSync,
        );
        expect(scope.files).toContain("apps/scan-runner/src/runtime.ts");
        expect(scope.files).toContain("apps/api/src/worker.ts");
        expect(scope.files).toContain("apps/api/src/ApiRuntime.ts");
        expect(scope.files).toContain("packages/scanner/src/scanner.ts");
        expect(scope.files).not.toContain("apps/api/src/ReplayDocuments.ts");
        expect(scope.files).not.toContain("apps/api/src/config/workerCoverage.ts");
        // `agent-protocols.ts` imports this module with inline `type` specifiers only. With
        // `verbatimModuleSyntax`, the bundle keeps that import and the module.
        expect(scope.files).toContain("packages/scanner/src/checkers/agent-protocols/module.ts");
        for (const file of scope.files) {
          expect(file).toMatch(/^(?:apps\/(?:scan-runner|api)|packages|lib)\/[^/]+\/?/);
          expect(file).not.toMatch(/\/(?:test|fixtures)\/|\.test\.ts$|\.stories\.tsx?$/);
          expect(file).not.toMatch(/^apps\/web\//);
        }
        expect(scope.excludes).toEqual(
          expect.arrayContaining(["apps/web/**", "packages/scanner/test/**"]),
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "includes browser routes, client modules and UI sources when includeBrowser is true",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = fileURLToPath(new URL("../../..", import.meta.url));
        const tracked = trackedPaths(yield* git(root, ["ls-files", "--stage", "-z"]));
        const scope = yield* inventoryScope(
          tracked,
          (file) =>
            fs
              .readFileString(path.join(root, file))
              .pipe(Effect.mapError(() => new DeployError({ message: `cannot read ${file}` }))),
          parseSync,
          { includeBrowser: true },
        );
        expect(scope.files).toContain("apps/web/src/routes/__root.tsx");
        expect(scope.files).toContain("apps/web/src/client/browser-coverage.ts");
        expect(scope.files).toContain("packages/ui/src/core/button.tsx");
        expect(scope.files).not.toContain("apps/web/src/routeTree.gen.ts");
        expect(scope.files).not.toContain("apps/web/src/Website.ts");
        expect(scope.files).not.toContain("apps/web/src/server.ts");
        for (const file of scope.files) {
          expect(file).not.toMatch(/^apps\/web\/src\/server\//);
          expect(file).not.toMatch(/\/(?:test|fixtures)\/|\.test\.tsx?$|\.stories\.tsx?$/);
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
