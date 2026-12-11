import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";
import { PRODUCTION_STAGE, guardCommand, guardStage } from "../src/stages.ts";

/** The message of a failed guard, or null when the guard lets the command run. */
const refusal = (stage: string, environment: string | undefined): string | null =>
  Effect.runSync(
    Effect.match(guardStage(stage, environment), {
      onFailure: (error) => error.message,
      onSuccess: () => null,
    }),
  );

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

  it("refuses ISAGENTREADY_ENV=production on another stage without echoing the stage value", () => {
    const secretStage = "EXAMPLE_SECRET_STAGE";
    const message = refusal(secretStage, "production");
    expect(message).toContain(`--stage ${PRODUCTION_STAGE}`);
    expect(message).not.toContain(secretStage);
  });

  it("lets each other stage run with a non-production environment", () => {
    expect(refusal("shadow", "preview")).toBeNull();
    expect(refusal("pr-12", "preview")).toBeNull();
    expect(refusal("live_bart", undefined)).toBeNull();
    expect(refusal("live_bart", "development")).toBeNull();
  });
});

describe("guardCommand", () => {
  const refused = (
    args: ReadonlyArray<string>,
    environment: string,
    variables: NodeJS.ProcessEnv = {},
  ): string | null =>
    Effect.runSync(
      Effect.match(guardCommand(args, { ...variables, ISAGENTREADY_ENV: environment }), {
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

  it("refuses --env-file-if-exists: Node reads it in the process of Alchemy (public issue #187)", () => {
    for (const args of [
      ["--stage", "pr-12", "--env-file-if-exists", "stage.env"],
      ["--stage", "pr-12", "--env-file-if-exists=stage.env"],
    ]) {
      const message = refused(args, "preview");
      expect(message).toContain("--env-file-if-exists are not allowed");
      expect(message).not.toContain("stage.env");
    }
  });

  it("checks the stage of the arguments", () => {
    expect(refused(["--stage", "prd"], "preview")).toContain("ISAGENTREADY_ENV=production");
    expect(refused(["--stage", "pr-12"], "preview")).toBeNull();
  });

  it("does not echo a mistyped --stage value on a production mismatch", () => {
    const secretStage = "EXAMPLE_SECRET_STAGE";
    for (const args of [["--stage", secretStage], [`--stage=${secretStage}`]]) {
      const message = refused(args, "production");
      expect(message).toContain(`--stage ${PRODUCTION_STAGE}`);
      expect(message).not.toContain(secretStage);
    }
  });

  it("lets the command of the hourly production deploy run", () => {
    expect(refused(["--stage", "prd", "--yes"], "production")).toBeNull();
    expect(refused(["--stage", "prd", "--yes"], "preview")).toContain(
      "ISAGENTREADY_ENV=production",
    );
  });

  it("reads the stage of --stage in both forms", () => {
    expect(refused(["--stage=prd", "--yes"], "preview")).toContain("ISAGENTREADY_ENV=production");
    expect(refused(["--stage=pr-12"], "preview")).toBeNull();
    expect(refused(["--stage", "prd"], "production")).toBeNull();
  });

  it("requires --stage: ALCHEMY_STAGE and .env are not certain (issue #272)", () => {
    expect(refused([], "preview")).toContain("needs --stage <name>");
    expect(refused([], "production")).toContain("needs --stage <name>");
    expect(refused(["--yes"], "preview", { ALCHEMY_STAGE: "" })).toContain("needs --stage <name>");
    expect(refused(["--yes"], "preview", { ALCHEMY_STAGE: "pr-12" })).toContain(
      "needs --stage <name>",
    );
  });

  it("ignores ALCHEMY_STAGE when --stage names the stage, as Alchemy does", () => {
    expect(refused(["--stage", "pr-12"], "preview", { ALCHEMY_STAGE: "prd" })).toBeNull();
    expect(refused(["--stage", "prd"], "preview", { ALCHEMY_STAGE: "pr-12" })).toContain(
      "ISAGENTREADY_ENV=production",
    );
  });

  it("refuses --stage without a value", () => {
    expect(refused(["--stage"], "preview")).toContain('"--stage" needs a value');
    expect(refused(["--stage="], "preview")).toContain('"--stage" needs a value');
    expect(refused(["--stage", ""], "preview")).toContain('"--stage" needs a value');
    expect(refused(["--stage", "--yes"], "preview")).toContain('"--stage" needs a value');
  });

  it("refuses a repeated --stage", () => {
    expect(refused(["--stage", "pr-12", "--stage=prd"], "preview")).toContain(
      '"--stage" more than once',
    );
    expect(refused(["--stage=pr-12", "--stage=pr-12"], "preview")).toContain(
      '"--stage" more than once',
    );
  });

  it("reads no flag after --, as the Alchemy CLI does", () => {
    expect(refused(["--stage", "pr-12", "--", "--stage=prd.ts"], "preview")).toBeNull();
    expect(refused(["--", "--stage=prd"], "preview")).toContain("needs --stage <name>");
    expect(refused(["--stage", "--", "prd"], "preview")).toContain('"--stage" needs a value');
  });

  it("reads --env-file only before --, because Alchemy reads a later one as a config path", () => {
    expect(refused(["--stage", "pr-12", "--", "--env-file=example.ts"], "preview")).toBeNull();
    expect(refused(["--stage", "pr-12", "--", "--env-file", "example.ts"], "preview")).toBeNull();
    expect(refused(["--env-file=stage.env", "--stage", "pr-12", "--"], "preview")).toContain(
      "--env-file",
    );
    expect(refused(["--stage", "prd", "--", "--env-file=example.ts"], "preview")).toContain(
      "ISAGENTREADY_ENV=production",
    );
  });
});
