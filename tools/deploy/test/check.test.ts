import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { parseSync } from "oxc-parser";
import { describe, expect, it } from "vite-plus/test";
import {
  apiBundleDirectory,
  checkApiBundle,
  DEFAULT_STACK,
  deployTarget,
  outputReadArgs,
  healthIsOk,
  stackNameOf,
  websiteUrl,
  type BundleFile,
} from "../src/check.ts";

/** The message of a failed effect, or null when it succeeds. */
const failure = <A, E extends { readonly message: string }>(
  effect: Effect.Effect<A, E>,
): string | null =>
  Effect.runSync(
    Effect.match(effect, { onFailure: (error) => error.message, onSuccess: () => null }),
  );

/**
 * A small copy of the shape of a shipped API bundle (`.alchemy/bundles/<stack>-<stage>-Api`):
 * minified static imports, and the dynamic import of the init with a template literal.
 */
const SHIPPED: ReadonlyArray<BundleFile> = [
  {
    name: "worker.js",
    source:
      'import{a as e}from"./Redacted-Dvi9hQm9.js";import{t}from"./rolldown-runtime-wltf3F7f.js";' +
      "export default R(F(()=>import(`./ApiRuntime-Cq8zrdT9.js`)),e=>e.apiRuntime);",
  },
  {
    name: "Redacted-Dvi9hQm9.js",
    source: 'import{t}from"./rolldown-runtime-wltf3F7f.js";import{s}from"./Stream-BNqpmkY2.js";',
  },
  { name: "rolldown-runtime-wltf3F7f.js", source: "export const t=1;" },
  { name: "Stream-BNqpmkY2.js", source: 'import{t}from"./rolldown-runtime-wltf3F7f.js";' },
  {
    name: "ApiRuntime-Cq8zrdT9.js",
    source: 'import{a}from"./Redacted-Dvi9hQm9.js";export const apiRuntime=1;',
  },
];

const replace = (name: string, source: string): ReadonlyArray<BundleFile> =>
  Arr.map(SHIPPED, (file) => (file.name === name ? { name, source } : file));

describe("checkApiBundle", () => {
  it("accepts a bundle that loads the init only with a dynamic import", () => {
    expect(failure(checkApiBundle(SHIPPED, parseSync))).toBeNull();
  });

  it("accepts each quote of the dynamic import", () => {
    for (const quote of ['"', "'"]) {
      const files = replace(
        "worker.js",
        `import{t}from"./rolldown-runtime-wltf3F7f.js";import(${quote}./ApiRuntime-Cq8zrdT9.js${quote});`,
      );
      expect(failure(checkApiBundle(files, parseSync))).toBeNull();
    }
  });

  it("refuses a bundle without an init chunk: the bundler inlined the dynamic import", () => {
    const inlined = Arr.filter(
      replace("worker.js", 'import{t}from"./rolldown-runtime-wltf3F7f.js";const r=1;'),
      (file) => !Str.startsWith("ApiRuntime-")(file.name),
    );
    expect(failure(checkApiBundle(inlined, parseSync))).toContain("has no init chunk");
  });

  it("refuses a bundle whose start loads the init chunk with a static import", () => {
    const files = replace(
      "Stream-BNqpmkY2.js",
      'import{t}from"./rolldown-runtime-wltf3F7f.js";import"./ApiRuntime-Cq8zrdT9.js";',
    );
    // The chunk name can come from `build.output.chunkFileNames` of the config, so the refusal
    // does not print it.
    expect(failure(checkApiBundle(files, parseSync))).toBe(
      "API bundle check: The start of the API Worker loads the init chunk with a static import. Load apps/api/src/ApiRuntime.ts only with import().",
    );
  });

  it("refuses a static re-export of the init chunk", () => {
    const files = replace(
      "worker.js",
      'export*from"./ApiRuntime-Cq8zrdT9.js";import(`./ApiRuntime-Cq8zrdT9.js`);',
    );
    expect(failure(checkApiBundle(files, parseSync))).toContain("with a static import");
  });

  it("refuses a bundle whose start never imports the init chunk", () => {
    const files = replace("worker.js", 'import{t}from"./rolldown-runtime-wltf3F7f.js";');
    expect(failure(checkApiBundle(files, parseSync))).toContain(
      "loads no init chunk with a dynamic import",
    );
  });

  it("refuses an import() text inside a string: it loads nothing", () => {
    const files = replace(
      "worker.js",
      'import{t}from"./rolldown-runtime-wltf3F7f.js";const s=\'import("./ApiRuntime-Cq8zrdT9.js")\';',
    );
    expect(failure(checkApiBundle(files, parseSync))).toContain(
      "loads no init chunk with a dynamic import",
    );
  });

  it("accepts static import text inside a string next to a real dynamic import", () => {
    const files = replace(
      "worker.js",
      "console.log('import\"./ApiRuntime-Cq8zrdT9.js\" is lazy');" +
        "const r=()=>import(`./ApiRuntime-Cq8zrdT9.js`);",
    );
    expect(failure(checkApiBundle(files, parseSync))).toBeNull();
  });

  it("accepts a chunk name with a dollar sign", () => {
    const files = [
      { name: "worker.js", source: 'const r=()=>import("./ApiRuntime-$DsAXvQ2I.js");' },
      { name: "ApiRuntime-$DsAXvQ2I.js", source: "export const apiRuntime=1;" },
    ];
    expect(failure(checkApiBundle(files, parseSync))).toBeNull();
  });

  it("reads the decoded value of an escaped string", () => {
    const files = [
      { name: "worker.js", source: 'const r=()=>import("./ApiRuntime-\\x41.js");' },
      { name: "ApiRuntime-A.js", source: "export const apiRuntime=1;" },
    ];
    expect(failure(checkApiBundle(files, parseSync))).toBeNull();
  });

  it("refuses a template literal with a substitution: the name is not known", () => {
    const files = replace(
      "worker.js",
      "const h=`Cq8zrdT9`;const r=()=>import(`./ApiRuntime-${h}.js`);",
    );
    expect(failure(checkApiBundle(files, parseSync))).toContain(
      "loads no init chunk with a dynamic import",
    );
  });

  it("refuses an entry that does not parse", () => {
    const files = replace("worker.js", "import(`./ApiRuntime-Cq8zrdT9.js`");
    expect(failure(checkApiBundle(files, parseSync))).toBe(
      "API bundle check: cannot parse a module of the bundle.",
    );
  });

  it("refuses a module that does not parse with fixed text: no parser diagnostic", () => {
    // The parser quotes the duplicate name: "Duplicated export 'BundleMark'".
    const files = replace(
      "Stream-BNqpmkY2.js",
      "const BundleMark=1;export{BundleMark,BundleMark};",
    );
    expect(failure(checkApiBundle(files, parseSync))).toBe(
      "API bundle check: cannot parse a module of the bundle.",
    );
  });

  it("refuses a bundle without the entry module", () => {
    const files = Arr.filter(SHIPPED, (file) => file.name !== "worker.js");
    expect(failure(checkApiBundle(files, parseSync))).toContain("has no worker.js");
  });
});

describe("healthIsOk", () => {
  it("accepts only 200 with the status ok", () => {
    expect(healthIsOk(200, '{"status":"ok"}')).toBe(true);
    expect(healthIsOk(200, '{ "status": "ok", "extra": 1 }')).toBe(true);
    expect(healthIsOk(503, '{"status":"degraded"}')).toBe(false);
    expect(healthIsOk(200, '{"status":"degraded"}')).toBe(false);
    expect(healthIsOk(500, '{"status":"ok"}')).toBe(false);
    expect(healthIsOk(200, "Internal error")).toBe(false);
    expect(healthIsOk(200, "")).toBe(false);
  });
});

describe("websiteUrl", () => {
  it("reads the URL of the Website Worker from the stack outputs", () => {
    const output =
      '{\n  "apiUrl": "https://api.example",\n  "websiteUrl": "https://web.example"\n}';
    expect(Effect.runSync(websiteUrl(output))).toBe("https://web.example");
  });

  it("skips the log lines that the Alchemy CLI prints on stdout", () => {
    const output =
      "[11:44:29.582] WARN: alchemy 2.0.0-beta.88 is available (you're on 2.0.0-beta.87).\n" +
      '{\n  "apiUrl": "https://api.example",\n  "websiteUrl": "https://web.example"\n}\n';
    expect(Effect.runSync(websiteUrl(output))).toBe("https://web.example");
  });

  it("fails without the URL", () => {
    expect(failure(websiteUrl("[11:44:34.113] WARN: a notice\nnull\n"))).toContain("websiteUrl");
    expect(failure(websiteUrl('{"apiUrl":"https://api.example"}'))).toContain("websiteUrl");
    expect(failure(websiteUrl(""))).toContain("websiteUrl");
    expect(failure(websiteUrl('{"websiteUrl":"not a url"}'))).toContain("websiteUrl");
  });
});

describe("deployTarget", () => {
  const target = (args: ReadonlyArray<string>) => Effect.runSync(deployTarget(args));
  const refusal = (args: ReadonlyArray<string>) => failure(deployTarget(args));

  it("takes the config of each form that it reads with certainty", () => {
    expect(target(["--config", "alternate.ts", "--stage", "x"]).config).toBe("alternate.ts");
    expect(target(["--config=alternate.ts", "--stage", "x"]).config).toBe("alternate.ts");
    expect(target(["-c", "alternate.ts", "--yes", "--stage", "x"]).config).toBe("alternate.ts");
    expect(target(["alternate.ts", "--stage", "x", "--yes"]).config).toBe("alternate.ts");
    expect(target(["--stage", "x", "--yes", "--dry-run"]).config).toBeNull();
  });

  it("refuses a flag that it does not know: its value could be the config", () => {
    expect(refusal(["--log-format", "json", "alternate.ts", "--stage", "x"])).toContain(
      "argument 1 is a flag that the check does not know",
    );
  });

  it("refuses combined short flags", () => {
    expect(refusal(["-yc=alternate.ts", "--stage", "x"])).toContain(
      "argument 1 is a flag that the check does not know",
    );
    expect(refusal(["-c=alternate.ts", "--stage", "x"])).toContain(
      "argument 1 is a flag that the check does not know",
    );
  });

  it("refuses a positional config after another argument", () => {
    expect(refusal(["--yes", "true", "alternate.ts", "--stage", "x"])).toContain(
      "argument 2 is a value without a flag",
    );
    expect(refusal(["--stage", "x", "alternate.ts"])).toContain(
      "argument 3 is a value without a flag",
    );
  });

  it("never prints a character of a refused flag (public issues #190 and #191)", () => {
    for (const arg of [
      "--token=EXAMPLE_ONLY",
      "--profileEXAMPLE_ONLY",
      "--profile EXAMPLE_ONLY",
      "--token\tEXAMPLE_ONLY",
      "--t\u00f6kenEXAMPLE_ONLY",
      "-cEXAMPLE_ONLY",
      "-xEXAMPLE_ONLY",
      "-\nEXAMPLE_ONLY",
      "-x",
    ]) {
      const message = refusal(["--stage", "x", arg]);
      expect(message).toContain("argument 3 is a flag that the check does not know");
      expect(message).not.toContain("EXAMPLE_ONLY");
      expect(Arr.every(Str.split("")(message ?? ""), (character) => character >= " ")).toBe(true);
    }
    expect(refusal(["--stage", "x", "EXAMPLE_ONLY"])).not.toContain("EXAMPLE_ONLY");
    expect(refusal(["--config", "EXAMPLE_ONLY", "-c", "b.ts", "--stage", "x"])).not.toContain(
      "EXAMPLE_ONLY",
    );
  });

  it("refuses more than one config, and a flag without a value", () => {
    expect(refusal(["alternate.ts", "--config", "other.ts", "--stage", "x"])).toContain(
      '"--config" more than once',
    );
    expect(refusal(["--config", "a.ts", "-c", "b.ts", "--stage", "x"])).toContain(
      '"--config" more than once',
    );
    expect(refusal(["--stage"])).toContain('"--stage" needs a value');
    expect(refusal(["--profile", "--yes", "--stage", "x"])).toContain('"--profile" needs a value');
  });

  it("refuses a repeated stage or profile: Alchemy refuses it after the coverage upload", () => {
    expect(refusal(["--stage=a", "--stage=b"])).toContain('"--stage" more than once');
    expect(refusal(["--stage", "a", "--profile=a", "--profile=b"])).toContain(
      '"--profile" more than once',
    );
  });

  it("accepts a repeated include or exclude, as Alchemy does", () => {
    expect(target(["--stage", "x", "--include", "A", "--include=B", "--exclude", "C"]).stage).toBe(
      "x",
    );
  });

  it("finds no config in the values of other flags", () => {
    expect(target(["--stage", "x", "--profile", "p", "--include", "App/a.ts"]).config).toBeNull();
    expect(target(["--exclude=App/**", "--yes", "--dry-run", "--stage", "x"]).config).toBeNull();
  });

  it("takes the stage of the command, in both forms", () => {
    expect(target(["--stage", "preview"]).stage).toBe("preview");
    expect(target(["--stage=preview"]).stage).toBe("preview");
    expect(target(["--stage", "Review_1-a"]).stage).toBe("Review_1-a");
  });

  it("refuses a stage name outside the pattern of Alchemy without echoing the value", () => {
    for (const invalid of ["review.v2", "_review", "-review", "review/1", "review v2"]) {
      const message = refusal([`--stage=${invalid}`]);
      expect(message).toContain('invalid "--stage" value');
      expect(message).not.toContain(invalid);
    }
    const secretStage = "SECRET.STAGE";
    const message = refusal(["--stage", secretStage]);
    expect(message).toContain('invalid "--stage" value');
    expect(message).not.toContain(secretStage);
  });

  it("refuses a repeated boolean flag, including aliases, as Alchemy does", () => {
    expect(refusal(["--stage", "review", "--yes", "-y"])).toContain('"--yes" more than once');
    expect(refusal(["--stage", "review", "-y", "--yes"])).toContain('"--yes" more than once');
    expect(refusal(["--stage", "review", "--yes", "--yes"])).toContain('"--yes" more than once');
    expect(refusal(["--stage", "review", "-y", "-y"])).toContain('"--yes" more than once');
    expect(refusal(["--stage", "review", "--help", "-h"])).toContain('"--help" more than once');
    expect(refusal(["--stage", "review", "--dry-run", "--dry-run"])).toContain(
      '"--dry-run" more than once',
    );
    expect(refusal(["--stage", "review", "--force", "--force"])).toContain(
      '"--force" more than once',
    );
    expect(refusal(["--stage", "review", "--adopt", "--adopt"])).toContain(
      '"--adopt" more than once',
    );
    expect(refusal(["--stage", "review", "--detailed", "--detailed"])).toContain(
      '"--detailed" more than once',
    );
    expect(refusal(["--stage", "review", "--detect-drift", "--detect-drift"])).toContain(
      '"--detect-drift" more than once',
    );
    expect(target(["--stage", "review", "--yes", "--", "--yes"]).config).toBe("--yes");
  });

  it("allows single --help or -h to bypass local stage pattern and other boolean duplicates, as Alchemy does", () => {
    expect(target(["--stage", "review.v2", "--help"]).stage).toBe("review.v2");
    expect(target(["--stage", "review", "--help", "--yes", "-y"]).stage).toBe("review");
    expect(target(["--stage", "review", "-h", "--yes", "-y"]).stage).toBe("review");
  });

  it("refuses --detect-drift with --include or --exclude, as Alchemy does", () => {
    for (const args of [
      ["--stage", "review", "--detect-drift", "--include", "App"],
      ["--stage", "review", "--exclude=App", "--detect-drift"],
      ["--stage", "review", "--detect-drift", "--include", "App", "--exclude", "Api", "--dry-run"],
    ]) {
      expect(refusal(args)).toContain('"--detect-drift" with "--include" or "--exclude"');
    }
    expect(target(["--stage", "review", "--include", "App", "--exclude", "Api"]).stage).toBe(
      "review",
    );
    expect(target(["--stage", "review", "--detect-drift"]).stage).toBe("review");
    expect(target(["--stage", "review", "--detect-drift", "--include", "App", "-h"]).stage).toBe(
      "review",
    );
  });

  it("requires --stage: ALCHEMY_STAGE, .env and the user name are not certain", () => {
    expect(refusal(["--yes"])).toContain("needs --stage");
    expect(refusal([])).toContain("needs --stage");
    expect(refusal(["--stage="])).toContain('"--stage" needs a value');
  });

  it("reads the config after the -- separator, as the Alchemy CLI does", () => {
    expect(target(["--stage", "review", "--", "alternate.ts"]).config).toBe("alternate.ts");
    expect(target(["--stage", "review", "--", "--env-file=example.ts"]).config).toBe(
      "--env-file=example.ts",
    );
    expect(target(["--stage", "review", "--yes", "--"])).toEqual({
      stage: "review",
      profile: null,
      config: null,
    });
  });

  it("reads no flag after the -- separator", () => {
    expect(target(["--stage", "x", "--", "--stage=prd"]).stage).toBe("x");
    expect(target(["--stage", "x", "--", "--"]).config).toBe("--");
    expect(refusal(["--", "--stage=x"])).toContain("needs --stage");
    expect(refusal(["--stage", "--", "x"])).toContain('"--stage" needs a value');
  });

  it("refuses more than one config with the -- separator", () => {
    expect(refusal(["--stage", "x", "--", "a.ts", "b.ts"])).toContain('"--config" more than once');
    expect(refusal(["a.ts", "--stage", "x", "--", "b.ts"])).toContain('"--config" more than once');
    expect(refusal(["--config", "a.ts", "--stage", "x", "--", "b.ts"])).toContain(
      '"--config" more than once',
    );
    expect(refusal(["--stage", "x", "--", ""])).toContain('"--config" needs a value');
  });

  it("reads the command of the hourly production deploy", () => {
    expect(target(["--stage", "prd", "--yes"])).toEqual({
      stage: "prd",
      profile: null,
      config: null,
    });
  });

  it("takes the profile of the command, in both forms", () => {
    expect(target(["--profile", "alternate", "--stage", "x"]).profile).toBe("alternate");
    expect(target(["--stage", "x", "--profile=alternate"]).profile).toBe("alternate");
    expect(target(["--stage", "x"]).profile).toBeNull();
  });
});

describe("outputReadArgs", () => {
  it("passes each value in the <flag>=<value> form: a value can start with a dash", () => {
    const args = outputReadArgs({
      ...Effect.runSync(
        deployTarget(["--config=-alternate.ts", "--stage=preview", "--profile=-p"]),
      ),
      stack: "demo",
    });
    expect(args).toEqual([
      "state",
      "read",
      "demo/preview/output",
      "--profile=-p",
      "--config=-alternate.ts",
    ]);
  });
});

describe("apiBundleDirectory", () => {
  it("is the folder where Alchemy writes the bundle of the Api resource", () => {
    expect(apiBundleDirectory({ stack: DEFAULT_STACK, stage: "preview" })).toBe(
      ".alchemy/bundles/isagentready-preview-Api",
    );
    expect(apiBundleDirectory({ stack: "demo", stage: "review" })).toBe(
      ".alchemy/bundles/demo-review-Api",
    );
  });
});

describe("stackNameOf", () => {
  const stackName = (path: string, source: string) =>
    Effect.runSync(stackNameOf(path, source, parseSync));
  const refusal = (path: string, source: string) => failure(stackNameOf(path, source, parseSync));

  it("reads Alchemy.Stack and named Stack calls with literal names", () => {
    expect(
      stackName(
        "alternate.ts",
        'import * as Alchemy from "alchemy";\nexport default Alchemy.Stack("demo", {}, eff);\n',
      ),
    ).toBe("demo");
    expect(
      stackName(
        "alternate.mjs",
        'import { Stack } from "alchemy";\nexport default Stack(`demo`, {}, eff);\n',
      ),
    ).toBe("demo");
    expect(
      stackName(
        "alternate.ts",
        'import { Stack as MakeStack } from "alchemy/Stack";\nexport default MakeStack("demo", {}, eff);\n',
      ),
    ).toBe("demo");
    expect(
      stackName(
        "alternate.ts",
        'import * as Alchemy from "alchemy";\nexport default Alchemy["Stack"]("demo", {}, eff);\n',
      ),
    ).toBe("demo");
  });

  it("reads curried Stack<Self>()(name, ...) calls and const bindings", () => {
    expect(
      stackName(
        "alternate.ts",
        'import * as Alchemy from "alchemy";\nexport default Alchemy.Stack<Self>()("demo", {}, eff);\n',
      ),
    ).toBe("demo");
    expect(
      stackName(
        "alternate.ts",
        'import { Stack } from "alchemy";\nconst NAME = "demo";\nconst stack = Stack(NAME, {}, eff);\nexport default stack;\n',
      ),
    ).toBe("demo");
    expect(
      stackName(
        "alternate.ts",
        'import { Stack } from "alchemy";\nconst stack = Stack("demo", {}, eff);\nexport { stack as default };\n',
      ),
    ).toBe("demo");
  });

  it("refuses configs whose stack name cannot be read with certainty", () => {
    expect(
      refusal(
        "helper.mjs",
        'import { makeStack } from "./helper.mjs";\nexport default makeStack("demo");\n',
      ),
    ).toContain("does not call Stack from alchemy");
    expect(
      refusal(
        "wrong-import.ts",
        'import { Stack } from "./fake-alchemy.ts";\nexport default Stack("demo", {}, eff);\n',
      ),
    ).toContain("does not call Stack from alchemy");
    expect(
      refusal(
        "computed.ts",
        'import { Stack } from "alchemy";\nexport default Stack(process.env.STACK ?? "demo", {}, eff);\n',
      ),
    ).toContain("not a valid literal string");
    expect(
      refusal(
        "mutable.ts",
        'import { Stack } from "alchemy";\nlet name = "demo";\nexport default Stack(name, {}, eff);\n',
      ),
    ).toContain("not a valid literal string");
    expect(refusal("reexport.ts", 'export { default } from "./other.ts";\n')).toContain(
      "no default export expression",
    );
    expect(refusal("broken.ts", "export default Stack(")).toContain("cannot parse the file.");
  });

  it("refuses a config that does not parse with fixed text: no parser diagnostic", () => {
    const fixed =
      'stack-deploy cannot read the stack name from the Alchemy config: cannot parse the file. Export Alchemy.Stack("<name>", { ... }, ...) or Stack("<name>", { ... }, ...) as the default export with a literal stack name and plain options.';
    // Issue #198: the first diagnostic of the parser quoted `Title` from the file.
    expect(refusal("config.tsx", "export default <Title></Other>")).toBe(fixed);
    // The parser quotes the key: "Duplicate import attribute key `ConfigMark`".
    expect(
      refusal("config.ts", 'import "./a.ts" with { ConfigMark: "1", ConfigMark: "2" };\n'),
    ).toBe(fixed);
  });

  it("refuses options that can override the stack name", () => {
    expect(
      refusal(
        "override.ts",
        'import { Stack } from "alchemy";\nexport default Stack("demo", { name: "actual", providers, state }, eff);\n',
      ),
    ).toContain("options");
    expect(
      refusal(
        "spread.ts",
        'import { Stack } from "alchemy";\nexport default Stack("demo", { ...extra, providers, state }, eff);\n',
      ),
    ).toContain("options");
    expect(
      refusal(
        "computed-key.ts",
        'import { Stack } from "alchemy";\nexport default Stack("demo", { [key]: "actual", providers, state }, eff);\n',
      ),
    ).toContain("options");
    expect(
      refusal(
        "opaque-options.ts",
        'import { Stack } from "alchemy";\nexport default Stack("demo", opts, eff);\n',
      ),
    ).toContain("options");
    expect(
      refusal(
        "const-override.ts",
        'import { Stack } from "alchemy";\nconst opts = { name: "actual", providers, state };\nexport default Stack("demo", opts, eff);\n',
      ),
    ).toContain("options");
    expect(
      refusal(
        "mutated-const-options.ts",
        'import { Stack } from "alchemy";\nconst opts = { providers, state };\nObject.assign(opts, { name: "actual" });\nexport default Stack("demo", opts, eff);\n',
      ),
    ).toContain("options");
    expect(
      refusal(
        "stack-override.ts",
        'import { Stack } from "alchemy";\nexport default Stack("demo", { providers, state, stack: { name: "actual" } }, eff);\n',
      ),
    ).toContain("options");
  });

  it("never prints the raw config path in refusal messages", () => {
    const message = refusal("broken.mjs?ref=EXAMPLE_SECRET", "export default Stack(");
    expect(message).not.toBeNull();
    expect(message).not.toContain("EXAMPLE_SECRET");
    expect(message).not.toContain("ref=");
  });

  it("refuses invalid stack names", () => {
    for (const literal of ['""', '"."', '".."', '"a/b"', '"a\\\\b"', '"-demo"']) {
      expect(
        refusal(
          "bad.ts",
          `import { Stack } from "alchemy";\nexport default Stack(${literal}, {}, eff);\n`,
        ),
      ).toContain("not a valid literal string");
    }
  });
});
