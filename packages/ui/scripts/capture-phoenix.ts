/**
 * Captures the HTML of each Phoenix Storybook story as the reference for the parity test.
 *
 * Start the Phoenix Storybook first (see docs/development/design-system.md), then run:
 *
 *     pnpm --filter @isagentready/ui capture-phoenix [base-url]
 *
 * The script reads the visual test page of each story (the iframe page of an example story)
 * and writes the content of each variation sandbox to `test/fixtures/phoenix/<group>/<story>.json`.
 */
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { sandboxes } from "../test/html.ts";

const packageRoot = path.resolve(import.meta.dirname, "..");
const storyRoot = path.resolve(packageRoot, "../../storybook");
const fixtureRoot = path.join(packageRoot, "test/fixtures/phoenix");
const baseUrl = process.argv[2] ?? "http://127.0.0.1:4417";

/** The story paths, for example `atoms/badge`, from the `*.story.exs` files. */
const storyPaths = async (): Promise<ReadonlyArray<string>> => {
  const entries = await readdir(storyRoot, { recursive: true });
  return entries
    .filter((entry) => entry.endsWith(".story.exs"))
    .map((entry) =>
      entry
        .replace(/\.story\.exs$/, "")
        .split(path.sep)
        .join("/"),
    )
    .toSorted();
};

/** A component story has a visual test page. An example story renders only in its iframe. */
const storyUrl = async (story: string): Promise<string> => {
  const source = await readFile(path.join(storyRoot, `${story}.story.exs`), "utf8");
  const route = source.includes("PhoenixStorybook.Story, :example") ? "iframe" : "visual_tests";
  return `${baseUrl}/storybook/${route}/${story}`;
};

const capture = async (story: string): Promise<string | null> => {
  const response = await fetch(await storyUrl(story));
  if (!response.ok) {
    return `${story}: HTTP ${response.status}`;
  }
  const groups = sandboxes(await response.text());
  if (groups.length === 0) {
    return `${story}: no variation sandbox`;
  }
  const file = path.join(fixtureRoot, `${story}.json`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify({ story, groups }, null, 2)}\n`);
  return null;
};

const stories = await storyPaths();
const errors: Array<string> = [];
for (const story of stories) {
  const error = await capture(story);
  if (error !== null) {
    errors.push(error);
  }
}
process.stdout.write(`Captured ${stories.length - errors.length} of ${stories.length} stories\n`);
process.stderr.write(errors.map((error) => `${error}\n`).join(""));
process.exitCode = errors.length === 0 ? 0 : 1;
