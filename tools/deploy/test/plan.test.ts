import * as Effect from "effect/Effect";
import * as PlatformError from "effect/PlatformError";
import * as Redacted from "effect/Redacted";
import * as Str from "effect/String";
import { describe, expect, it } from "vite-plus/test";
import {
  alchemyEnv,
  BROWSER_COVERAGE_MANIFEST_PATH,
  commitSha,
  coverageManifestFailure,
  deployPlan,
  DeployError,
  deploysNothing,
  inventoryArgs,
  inventoryFailure,
  inventoryFailureMessage,
  requireCleanTree,
  resolveFallowProjectId,
  sourceMapsArgs,
  sourceMapsFailure,
  staticFindingsArgs,
  staticFindingsFailure,
  waitCommand,
} from "../src/plan.ts";

/** Test values with the prefixes of the key types. They are not keys of Fallow Cloud. */
const FULL = "fallow_live_k1_plan-test-value";
const INGEST = "fallow_pub_k1_plan-test-value";
const SERVER_INGEST = "fallow_srv_k1_plan-test-value";
const READ_ONLY = "fallow_read_k1_plan-test-value";
const SHA = "0123456789abcdef0123456789abcdef01234567";

/** The message of a failed effect, or null when it succeeds. */
const failure = <A, E extends { readonly message: string }>(
  effect: Effect.Effect<A, E>,
): string | null =>
  Effect.runSync(
    Effect.match(effect, { onFailure: (error) => error.message, onSuccess: () => null }),
  );

describe("deployPlan", () => {
  it("deploys without coverage when no key is set", () => {
    expect(Effect.runSync(deployPlan({}))).toEqual({ _tag: "WithoutCoverage" });
    expect(Effect.runSync(deployPlan({ FALLOW_API_KEY: "", FALLOW_INGEST_KEY: "" }))).toEqual({
      _tag: "WithoutCoverage",
    });
  });

  it("deploys with coverage when both keys have the correct prefix", () => {
    for (const ingestKey of [INGEST, SERVER_INGEST]) {
      const plan = Effect.runSync(
        deployPlan({ FALLOW_API_KEY: FULL, FALLOW_INGEST_KEY: ingestKey }),
      );
      expect(plan._tag).toBe("WithCoverage");
      if (plan._tag === "WithCoverage") {
        expect(Redacted.value(plan.apiKey)).toBe(FULL);
        expect(plan.endpoint).toBe("https://api.fallow.cloud");
        expect(plan.browserCoverage).toBe(false);
        expect(Redacted.isRedacted(plan.apiKey)).toBe(true);
      }
    }
    for (const flag of [undefined, "", "false", "0", "yes"]) {
      const withoutOptIn = Effect.runSync(
        deployPlan({
          FALLOW_API_KEY: FULL,
          FALLOW_INGEST_KEY: SERVER_INGEST,
          FALLOW_BROWSER_INGEST_KEY: INGEST,
          ...(flag === undefined ? {} : { FALLOW_BROWSER_COVERAGE: flag }),
        }),
      );
      expect(withoutOptIn._tag).toBe("WithCoverage");
      if (withoutOptIn._tag === "WithCoverage") {
        expect(withoutOptIn.browserCoverage).toBe(false);
      }
    }
    for (const flag of ["true", "1"]) {
      const withBrowser = Effect.runSync(
        deployPlan({
          FALLOW_API_KEY: FULL,
          FALLOW_INGEST_KEY: SERVER_INGEST,
          FALLOW_BROWSER_INGEST_KEY: INGEST,
          FALLOW_BROWSER_COVERAGE: flag,
        }),
      );
      expect(withBrowser._tag).toBe("WithCoverage");
      if (withBrowser._tag === "WithCoverage") {
        expect(withBrowser.browserCoverage).toBe(true);
      }
    }
  });

  it("refuses one key without the other, or a key of the wrong type", () => {
    const cases = [
      { FALLOW_API_KEY: FULL },
      { FALLOW_INGEST_KEY: INGEST },
      { FALLOW_INGEST_KEY: SERVER_INGEST },
      { FALLOW_BROWSER_INGEST_KEY: INGEST },
      { FALLOW_BROWSER_COVERAGE: "true" },
      { FALLOW_BROWSER_COVERAGE: "1" },
      { FALLOW_API_KEY: FULL, FALLOW_INGEST_KEY: SERVER_INGEST, FALLOW_BROWSER_COVERAGE: "true" },
      { FALLOW_API_KEY: FULL, FALLOW_INGEST_KEY: SERVER_INGEST, FALLOW_BROWSER_COVERAGE: "1" },
      { FALLOW_API_KEY: INGEST, FALLOW_INGEST_KEY: INGEST },
      { FALLOW_API_KEY: SERVER_INGEST, FALLOW_INGEST_KEY: SERVER_INGEST },
      { FALLOW_API_KEY: FULL, FALLOW_INGEST_KEY: FULL },
      { FALLOW_API_KEY: FULL, FALLOW_INGEST_KEY: READ_ONLY },
      { FALLOW_API_KEY: FULL, FALLOW_INGEST_KEY: SERVER_INGEST, FALLOW_BROWSER_INGEST_KEY: FULL },
      {
        FALLOW_API_KEY: FULL,
        FALLOW_INGEST_KEY: SERVER_INGEST,
        FALLOW_BROWSER_INGEST_KEY: SERVER_INGEST,
      },
    ];
    for (const variables of cases) {
      const message = failure(deployPlan(variables));
      expect(message).not.toBeNull();
      expect(message).not.toContain("plan-test-value");
    }
  });
});

describe("requireCleanTree", () => {
  it("accepts an empty status and refuses a changed or new file", () => {
    expect(failure(requireCleanTree(""))).toBeNull();
    expect(failure(requireCleanTree("\n"))).toBeNull();
    const fixed =
      "A deploy with coverage needs a clean tree. Run git status to see each change, commit or remove it, then deploy again.";
    expect(failure(requireCleanTree(" M alchemy.run.ts\n"))).toBe(fixed);
    // The status names each untracked file, also an alternate config from --config.
    expect(failure(requireCleanTree("?? ConfigMark.ts\n"))).toBe(fixed);
  });
});

describe("commitSha", () => {
  it("accepts only a full commit SHA", () => {
    expect(Effect.runSync(commitSha(`${SHA}\n`))).toBe(SHA);
    expect(failure(commitSha("0123abc"))).not.toBeNull();
    expect(failure(commitSha(""))).not.toBeNull();
  });
});

describe("waitCommand", () => {
  it("names the project and the deployed SHA", () => {
    expect(waitCommand(SHA)).toContain("--project-id=isagentready/isagentready");
    expect(waitCommand(SHA, "fork/repo")).toContain("--project-id=fork/repo");
    expect(waitCommand(SHA)).toContain(`--git-sha=${SHA}`);
  });
});

describe("resolveFallowProjectId", () => {
  it("reads FALLOW_PROJECT_ID from the environment and falls back to the default", () => {
    expect(resolveFallowProjectId({})).toBe("isagentready/isagentready");
    expect(resolveFallowProjectId({ FALLOW_PROJECT_ID: "fork/repo" })).toBe("fork/repo");
  });
});

describe("deploysNothing", () => {
  it("finds the flags that deploy nothing", () => {
    expect(deploysNothing(["--stage", "production"])).toBe(false);
    expect(deploysNothing(["--stage", "production", "--yes"])).toBe(false);
    expect(deploysNothing(["--stage", "production", "--dry-run"])).toBe(true);
    expect(deploysNothing(["--help"])).toBe(true);
    expect(deploysNothing(["-h"])).toBe(true);
    // Alchemy reads each argument after `--` as the config path, not as a flag.
    expect(deploysNothing(["--stage", "x", "--", "--dry-run"])).toBe(false);
    expect(deploysNothing(["--stage", "x", "--dry-run", "--"])).toBe(true);
  });
});

describe("alchemyEnv", () => {
  it("gives the SHA and removes the full key and the copy of varlock", () => {
    expect(alchemyEnv(SHA)).toEqual({
      FALLOW_COMMIT_SHA: SHA,
      FALLOW_API_KEY: undefined,
      __VARLOCK_ENV: undefined,
      _VARLOCK_ENV_KEY: undefined,
    });
  });
});

describe("inventoryArgs", () => {
  it("uploads caller edges and limits the inventory with one exclude argument per glob", () => {
    expect(
      inventoryArgs("owner/repo", SHA, [
        "apps/api/**",
        "alchemy.run.ts",
        "packages/scanner/test/**",
      ]),
    ).toEqual([
      "coverage",
      "upload-inventory",
      "--with-callers",
      "--project-id=owner/repo",
      `--git-sha=${SHA}`,
      "--exclude-paths=apps/api/**",
      "--exclude-paths=alchemy.run.ts",
      "--exclude-paths=packages/scanner/test/**",
    ]);
  });
});

describe("inventoryFailure", () => {
  it("prints only fixed text for a platform error: its message holds the command line", () => {
    const error = inventoryFailure(
      SHA,
      PlatformError.systemError({
        _tag: "NotFound",
        module: "ChildProcess",
        method: "spawn",
        description: "spawn fallow --exclude-paths=ArgumentMark.ts ENOENT",
      }),
    );
    expect(error.message).toBe(
      `The inventory upload of ${SHA} did not complete: ChildProcess.spawn failed (NotFound). The entry does not print the details, because they can hold an argument. The deploy continues. Upload the inventory again with a new deploy.`,
    );
  });

  it("keeps the message and the exit code of a deploy error", () => {
    expect(
      inventoryFailure(
        SHA,
        new DeployError({ message: "fallow coverage ended with exit code 12.", exitCode: 12 }),
      ).message,
    ).toContain("ended with exit code 12 (authentication rejected).");
  });
});

describe("inventoryFailureMessage", () => {
  it("does not claim that Fallow Cloud refused an upload that ended with a network error", () => {
    const message = inventoryFailureMessage(SHA, {
      message: "fallow coverage ended with exit code 7.",
      exitCode: 7,
    });
    expect(message).toBe(
      `The inventory upload of ${SHA} did not complete: fallow coverage ended with exit code 7 (network error; Fallow Cloud can still have the inventory). The deploy continues. Upload the inventory again with a new deploy.`,
    );
    expect(message).not.toContain("did not take");
  });

  it.each([
    [10, "validation error"],
    [11, "payload too large"],
    [12, "authentication rejected"],
    [13, "server error"],
  ])("names the meaning of fallow exit code %i", (exitCode, meaning) => {
    expect(
      inventoryFailureMessage(SHA, {
        message: `fallow coverage ended with exit code ${exitCode}.`,
        exitCode,
      }),
    ).toContain(`ended with exit code ${exitCode} (${meaning}).`);
  });

  it("keeps the cause as it is for an exit code without a documented meaning", () => {
    expect(
      inventoryFailureMessage(SHA, {
        message: "fallow coverage ended with exit code 1.",
        exitCode: 1,
      }),
    ).toBe(
      `The inventory upload of ${SHA} did not complete: fallow coverage ended with exit code 1. The deploy continues. Upload the inventory again with a new deploy.`,
    );
  });

  it("keeps the cause of a failure without an exit code, for example a time limit", () => {
    expect(
      inventoryFailureMessage(SHA, {
        message: "fallow coverage did not end within 10m.",
        exitCode: undefined,
      }),
    ).toBe(
      `The inventory upload of ${SHA} did not complete: fallow coverage did not end within 10m. The deploy continues. Upload the inventory again with a new deploy.`,
    );
  });
});

describe("sourceMapsArgs and sourceMapsFailure", () => {
  it("builds upload-source-maps arguments for the web client bundle", () => {
    expect(sourceMapsArgs("owner/repo", SHA, "https://api.fallow.cloud")).toEqual([
      "coverage",
      "upload-source-maps",
      "--dir=apps/web/dist/client",
      "--repo=owner/repo",
      `--git-sha=${SHA}`,
      "--endpoint=https://api.fallow.cloud",
    ]);
  });

  it("maps documented exit codes on client source-map upload failure", () => {
    expect(
      sourceMapsFailure(
        SHA,
        new DeployError({ message: "fallow coverage ended with exit code 12.", exitCode: 12 }),
      ).message,
    ).toContain("ended with exit code 12 (authentication rejected).");
  });
});

describe("staticFindingsArgs and staticFindingsFailure", () => {
  it("builds upload-static-findings arguments for the deployed SHA", () => {
    expect(staticFindingsArgs("owner/repo", SHA)).toEqual([
      "coverage",
      "upload-static-findings",
      `--project-id=owner/repo`,
      `--git-sha=${SHA}`,
    ]);
  });

  it("maps documented exit codes on static-findings upload failure", () => {
    expect(
      staticFindingsFailure(
        SHA,
        new DeployError({ message: "fallow coverage ended with exit code 12.", exitCode: 12 }),
      ).message,
    ).toContain("ended with exit code 12 (authentication rejected).");
  });
});

describe("BROWSER_COVERAGE_MANIFEST_PATH and coverageManifestFailure", () => {
  it("uses the repository-relative compact manifest path outside public assets", () => {
    expect(BROWSER_COVERAGE_MANIFEST_PATH).toBe(".fallow/coverage-manifest.json");
  });

  it("extracts an HTTP status code without leaking keys or raw response bodies", () => {
    const authError = new Error(
      "Failed to upload coverage manifest (401 Unauthorized): Bearer fallow_live_k1_SECRET",
    );
    const authMessage = coverageManifestFailure(SHA, authError).message;
    expect(authMessage).toBe(
      `The browser coverage manifest upload of ${SHA} did not complete (status 401). Upload the coverage manifest again with a new deploy.`,
    );
    expect(authMessage).not.toContain("fallow_live_k1_");
    expect(authMessage).not.toContain("SECRET");

    const htmlError = new Error(
      `Failed to upload coverage manifest (502 Bad Gateway): <html><body>${Str.repeat(500)("x")}</body></html>`,
    );
    const htmlMessage = coverageManifestFailure(SHA, htmlError).message;
    expect(htmlMessage).toBe(
      `The browser coverage manifest upload of ${SHA} did not complete (status 502). Upload the coverage manifest again with a new deploy.`,
    );
    expect(htmlMessage).not.toContain("<html>");
    expect(htmlMessage).not.toContain("xxxxx");
  });

  it("extracts a safe Node error code without leaking raw paths or messages", () => {
    const missing = Object.assign(
      new Error("ENOENT: no such file or directory, open '/private/secret/path'"),
      { code: "ENOENT" },
    );
    const message = coverageManifestFailure(SHA, missing).message;
    expect(message).toBe(
      `The browser coverage manifest upload of ${SHA} did not complete (ENOENT). Upload the coverage manifest again with a new deploy.`,
    );
    expect(message).not.toContain("/private/secret/path");
  });

  it("returns fixed text when no HTTP status or safe error code is present", () => {
    const generic = new Error("unexpected token fallow_live_k1_SECRET");
    const fixed = `The browser coverage manifest upload of ${SHA} did not complete. Upload the coverage manifest again with a new deploy.`;
    expect(coverageManifestFailure(SHA, generic).message).toBe(fixed);
    expect(coverageManifestFailure(SHA, generic).message).not.toContain("SECRET");
    expect(coverageManifestFailure(SHA, null).message).toBe(fixed);
    expect(coverageManifestFailure(SHA, { code: "not-a-node-code!" }).message).toBe(fixed);
  });
});
