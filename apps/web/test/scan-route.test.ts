// @vitest-environment happy-dom
/** The scan route in the real route tree: which navigation loads its data again. */
import type { ScanPageModel } from "@isagentready/scan-page/model";
import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { routeTree } from "../src/routeTree.gen.ts";
import type { ApiResult } from "../src/server/api-client.ts";
import { defaultShellConfig } from "../src/shell/context.ts";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const loadScanPage = vi.fn<() => Promise<ApiResult<ScanPageModel>>>();
const loadEnteredPage = vi.fn<(input: { readonly data: { readonly url: string } }) => unknown>();

vi.mock("../src/pages/scan/server-functions.ts", async (original) => ({
  ...(await original<object>()),
  loadScanPage: () => loadScanPage(),
  loadEnteredPage: async (input: { readonly data: { readonly url: string } }) =>
    loadEnteredPage(input),
}));

const missing = (domain: string): ApiResult<ScanPageModel> => ({
  ok: true,
  data: { kind: "missing", domain },
});

beforeEach(() => {
  loadScanPage.mockReset();
  loadEnteredPage.mockReset();
});

it("loads the scan again when only the entered page of the URL changes", async () => {
  loadScanPage.mockResolvedValueOnce(missing("before.example"));
  loadEnteredPage.mockResolvedValue({ url: "https://example.com/guide", path_text: "/guide" });
  const router = createRouter({
    routeTree,
    context: { shell: defaultShellConfig },
    history: createMemoryHistory({ initialEntries: ["/en/scan/example.com"] }),
  });
  await router.load();
  const shown = (): unknown => router.state.matches.at(-1)?.loaderData;
  expect(shown()).toMatchObject({ model: { domain: "before.example" } });

  loadScanPage.mockResolvedValue(missing("after.example"));
  await router.navigate({ href: "/en/scan/example.com?page=https%3A%2F%2Fexample.com%2Fguide" });
  expect(shown()).toMatchObject({ model: { domain: "after.example" } });
  expect(loadEnteredPage).toHaveBeenCalledWith({
    data: { url: "https://example.com/guide", domain: "example.com" },
  });
});
