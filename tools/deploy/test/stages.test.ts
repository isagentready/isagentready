import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";
import { PRODUCTION_STAGE, guardCommand, guardStage, stageOf } from "../src/stages.ts";

/** The message of a failed guard, or null when the guard lets the command run. */
const refusal = (stage: string | null, environment: string | undefined): string | null =>
  Effect.runSync(
    Effect.match(guardStage(stage, environment), {
      onFailure: (error) => error.message,
      onSuccess: () => null,
    }),
  );

describe("stageOf", () => {
  it("reads --stage in both forms, then ALCHEMY_STAGE", () => {
    expect(stageOf(["--stage", "prd"], {})).toBe("prd");
    expect(stageOf(["--stage=prd", "--yes"], {})).toBe("prd");
    expect(stageOf(["--yes"], { ALCHEMY_STAGE: "prd" })).toBe("prd");
    expect(stageOf(["--stage", "shadow"], { ALCHEMY_STAGE: "prd" })).toBe("shadow");
  });

  it("gives null when the arguments and the environment name no stage", () => {
    expect(stageOf([], {})).toBeNull();
    expect(stageOf(["--stage"], { ALCHEMY_STAGE: "" })).toBeNull();
  });
});

describe("guardStage", () => {
  it("names the production stage prd", () => {
    expect(PRODUCTION_STAGE).toBe("prd");
  });

  it("lets prd run only with ISAGENTREADY_ENV=production", () => {
    expect(refusal("prd", "production")).toBeNull();
    for (const environment of ["preview", "development", "", undefined, "Production"]) {
      expect(refusal("prd", environment)).toContain("ISAGENTREADY_ENV=production");
    }
  });

  it("refuses ISAGENTREADY_ENV=production on each other stage", () => {
    for (const stage of ["shadow", "preview", "pr-12", "live_bart", "prd-copy", "PRD"]) {
      expect(refusal(stage, "production")).toContain(`--stage ${PRODUCTION_STAGE}`);
    }
  });

  it("refuses ISAGENTREADY_ENV=production without a stage", () => {
    expect(refusal(null, "production")).toContain(`--stage ${PRODUCTION_STAGE}`);
    expect(refusal(null, "preview")).toBeNull();
  });

  it("lets each other stage run with a non-production environment", () => {
    expect(refusal("shadow", "preview")).toBeNull();
    expect(refusal("pr-12", "preview")).toBeNull();
    expect(refusal("live_bart", undefined)).toBeNull();
    expect(refusal("live_bart", "development")).toBeNull();
  });
});

describe("guardCommand", () => {
  const refused = (args: ReadonlyArray<string>, environment: string): string | null =>
    Effect.runSync(
      Effect.match(guardCommand(args, { ISAGENTREADY_ENV: environment }), {
        onFailure: (error) => error.message,
        onSuccess: () => null,
      }),
    );

  it("refuses --env-file, because the file can name the stage", () => {
    expect(refused(["--env-file", "stage.env"], "preview")).toContain("--env-file");
    expect(refused(["--stage", "pr-12", "--env-file=stage.env"], "preview")).toContain(
      "--env-file",
    );
  });

  it("checks the stage of the arguments", () => {
    expect(refused(["--stage", "prd"], "preview")).toContain("ISAGENTREADY_ENV=production");
    expect(refused(["--stage", "pr-12"], "preview")).toBeNull();
  });
});
