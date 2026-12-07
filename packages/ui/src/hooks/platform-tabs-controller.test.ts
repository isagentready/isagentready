import { expect, test } from "vite-plus/test";
import {
  createPlatformTabsController,
  type PlatformTabsController,
} from "./platform-tabs-controller.ts";

const setup = (): {
  readonly calls: Array<string>;
  readonly controller: PlatformTabsController;
} => {
  const calls: Array<string> = [];
  const controller = createPlatformTabsController({
    activate: (platform) => calls.push(`activate:${platform}`),
    persist: (platform) => calls.push(`persist:${platform}`),
  });
  return { calls, controller };
};

test("a selection activates the platform and stores it", () => {
  const { calls, controller } = setup();
  controller.select("codex");
  expect(calls).toEqual(["activate:codex", "persist:codex"]);
});

test("a stale stored value falls back to the current valid platform", () => {
  const { controller } = setup();
  expect(controller.resolve("removed-platform", "codex", ["claude", "codex", "gemini"])).toBe(
    "codex",
  );
});

test("stale stored and selected values fall back to the first platform", () => {
  const { controller } = setup();
  expect(
    controller.resolve("removed-platform", "also-removed", ["claude", "codex", "gemini"]),
  ).toBe("claude");
  expect(controller.resolve("removed-platform", null, [])).toBeNull();
});
