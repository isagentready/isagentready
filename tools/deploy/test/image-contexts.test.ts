/** The deploy removes the bundle chunks of earlier deploys from the build folders of its stage. */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Order from "effect/Order";
import { clearImageContexts } from "../src/imageContexts.ts";

const TARGET = { stack: "isagentready", stage: "preview" };
const ALL = ["Dockerfile", "chunk-a1.js", "chunk-b2.js", "index.mjs"];

describe("clearImageContexts", () => {
  it.effect("removes the chunks of each container of the stage, and nothing else", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "image-contexts-" });
      const write = (folder: string) =>
        Effect.andThen(
          fs.makeDirectory(`${root}/${folder}`),
          Effect.forEach(ALL, (file) => fs.writeFileString(`${root}/${folder}/${file}`, "")),
        );
      const files = (folder: string) =>
        Effect.map(fs.readDirectory(`${root}/${folder}`), Arr.sort(Order.String));
      yield* Effect.forEach(
        [
          "isagentready-preview-ScanRunner-container",
          "isagentready-preview-ToolRunner-container",
          "isagentready-prd-ScanRunner-container",
          "isagentready-preview-blue-ScanRunner-container",
          "isagentready-preview-Other",
        ],
        write,
      );

      yield* clearImageContexts(TARGET, root);

      const cleared = ["Dockerfile", "index.mjs"];
      expect(yield* files("isagentready-preview-ScanRunner-container")).toEqual(cleared);
      expect(yield* files("isagentready-preview-ToolRunner-container")).toEqual(cleared);
      expect(yield* files("isagentready-prd-ScanRunner-container")).toEqual(ALL);
      expect(yield* files("isagentready-preview-blue-ScanRunner-container")).toEqual(ALL);
      expect(yield* files("isagentready-preview-Other")).toEqual(ALL);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("does nothing in a checkout without a deploy", () =>
    clearImageContexts(TARGET, "no-such-folder").pipe(Effect.provide(NodeServices.layer)),
  );
});
