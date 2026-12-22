/**
 * The build folders of the runner images. Alchemy keeps one folder for each container of a stage
 * (`getStableContextDir` in `alchemy/src/Bundle/TempRoot.ts`) and does not clear it. The names of
 * the bundle chunks hold a hash, and the Dockerfile copies each `*.js` file, so without this step
 * an image also holds the chunks of all earlier deploys from the same checkout. A runner reads the
 * source map of each chunk in its image, so old chunks also cost time.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as PlatformError from "effect/PlatformError";
import * as Str from "effect/String";
import type { ResolvedTarget } from "./check.ts";

const CONTEXT_ROOT = ".alchemy/tmp";

/** Removes the bundle chunks of earlier deploys. Alchemy writes the chunks of this deploy again. */
export const clearImageContexts = (
  target: Pick<ResolvedTarget, "stack" | "stage">,
  root: string = CONTEXT_ROOT,
): Effect.Effect<void, PlatformError.PlatformError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    if (!(yield* fs.exists(root))) {
      return;
    }
    const prefix = `${target.stack}-${target.stage}-`;
    // The name of a container holds no hyphen. A hyphen in the rest means another stage: the
    // folders of stage `pr-1-blue` also start with the prefix of stage `pr-1`.
    const contexts = Arr.filter(
      yield* fs.readDirectory(root),
      (name) =>
        Str.startsWith(prefix)(name) && /^[^-]+-container$/.test(Str.slice(prefix.length)(name)),
    );
    yield* Effect.forEach(
      contexts,
      (context) =>
        Effect.flatMap(fs.readDirectory(`${root}/${context}`), (files) =>
          Effect.forEach(
            Arr.filter(files, Str.endsWith(".js")),
            (file) => fs.remove(`${root}/${context}/${file}`),
            { discard: true },
          ),
        ),
      { discard: true },
    );
  });
