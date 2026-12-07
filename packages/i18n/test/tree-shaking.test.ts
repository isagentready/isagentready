import path from "node:path";
import { build, type Rolldown } from "vite-plus";
import { describe, expect, it } from "vite-plus/test";

const entry = path.join(import.meta.dirname, "fixtures/one-message-entry.ts");

const isOutput = (value: unknown): value is Rolldown.RolldownOutput =>
  typeof value === "object" && value !== null && "output" in value;

/** Builds the entry as a browser bundle and returns the JavaScript of each chunk. */
const bundle = async (): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ["es"], fileName: "entry" },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .filter(isOutput)
    .flatMap((output) => output.output)
    .map((chunk) => (chunk.type === "chunk" ? chunk.code : ""))
    .join("\n");
};

describe("browser bundle", () => {
  it("contains the used message in each locale and leaves out the unused messages", async () => {
    const code = await bundle();
    expect(code).toContain("Save schedule");
    expect(code).toContain("Planning opslaan");
    expect(code).not.toContain("Save to my workspace");
    expect(code).not.toContain("Opslaan in mijn werkruimte");
    expect(code).not.toContain("async_hooks");
  }, 60_000);
});
