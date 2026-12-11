import { describe, expect, it } from "vite-plus/test";
import {
  holdHydrationAfterTraversal,
  traversedBeforeHydration,
  type HydrationDocument,
} from "../src/shell/hydration-guard.ts";

const origin = "https://isagentready.com";

const documentAt = (
  loadedPath: string | undefined,
  currentPath: string,
): HydrationDocument & { readonly reloads: () => number } => {
  let reloads = 0;
  return {
    loadedUrl: loadedPath === undefined ? undefined : `${origin}${loadedPath}`,
    currentUrl: `${origin}${currentPath}`,
    reload: () => {
      reloads += 1;
    },
    reloads: () => reloads,
  };
};

describe("traversedBeforeHydration", () => {
  it("is true when a Back changed the path before the hydration", () => {
    expect(traversedBeforeHydration(documentAt("/en/rankings", "/en"))).toBe(true);
  });

  it("is true when a traversal changed only the query", () => {
    expect(traversedBeforeHydration(documentAt("/en/rankings?page=2", "/en/rankings"))).toBe(true);
  });

  it("is false for the loaded URL", () => {
    expect(traversedBeforeHydration(documentAt("/en/rankings?page=2", "/en/rankings?page=2"))).toBe(
      false,
    );
  });

  it("is false when only the fragment changed", () => {
    expect(traversedBeforeHydration(documentAt("/en/rankings", "/en/rankings#top"))).toBe(false);
  });

  it("is false when the browser gives no navigation entry", () => {
    expect(traversedBeforeHydration(documentAt(undefined, "/en"))).toBe(false);
  });
});

describe("holdHydrationAfterTraversal", () => {
  it("reloads the current URL and holds the hydration after a traversal", async () => {
    const document = documentAt("/en/rankings", "/en");
    const held = holdHydrationAfterTraversal(document);

    expect(document.reloads()).toBe(1);
    expect(held).toBeInstanceOf(Promise);
    const settled = await Promise.race([
      held?.then(() => "settled"),
      new Promise((resolve) => setTimeout(() => resolve("pending"), 20)),
    ]);
    expect(settled).toBe("pending");
  });

  it("lets the hydration continue without a traversal", () => {
    const document = documentAt("/en/rankings", "/en/rankings");

    expect(holdHydrationAfterTraversal(document)).toBeUndefined();
    expect(document.reloads()).toBe(0);
  });
});
