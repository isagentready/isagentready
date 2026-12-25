// @vitest-environment happy-dom
import { createMemoryHistory, createRouter, RouterContextProvider } from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { routeTree } from "../src/routeTree.gen.ts";
import { defaultShellConfig } from "../src/shell/context.ts";
import { renderRouterLink } from "../src/shell/router-link.tsx";

vi.mock("cloudflare:workers", () => ({ env: {} }));

/** The real routes of the browser. They do not hold a route that has only server handlers. */
const router = createRouter({
  routeTree,
  context: { shell: defaultShellConfig },
  history: createMemoryHistory({ initialEntries: ["/en/scan/example.com"] }),
});

// The tests look at the click only. No page loads its data.
vi.spyOn(router, "navigate").mockResolvedValue(undefined);

const clickHref = (
  href: string,
  onTestFinished: (fn: () => void) => void,
  from = "/en/scan/example.com",
): boolean => {
  // The tests share the router. Each click starts on the page of `from`.
  router.history.replace(from);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  act(() => {
    root.render(
      <RouterContextProvider router={router}>
        {renderRouterLink({ href, children: "Link" })}
      </RouterContextProvider>,
    );
  });
  const anchor = container.querySelector("a");
  if (anchor === null) {
    return expect.unreachable("expected an anchor element");
  }
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  act(() => {
    anchor.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

describe("renderRouterLink", () => {
  it.for([
    "/api/v2/scans/example.com/report?locale=en",
    "/api/v2/checkpoints",
    "/a2a/agent",
    "/openapi.json",
    "/.well-known/mcp/server-card.json",
    "/badge/example.com.svg",
    "/og/scan/example.com",
    "/favicon/example.com",
    "/en/reports/token-123",
    "/en/feed.xml",
    "/en/audits/0b0c1f4e-7f9a-4c55-9a39-4f1f7c3c2d10/access-link",
    "/en/audits/0b0c1f4e-7f9a-4c55-9a39-4f1f7c3c2d10/export/pdf",
    "/en/scan/example.com?export=prompt",
    "/en/scan/example.com?export=markdown",
    "/nl/scan/example.com/snapshots/123e4567-e89b-42d3-a456-426614174000?export=markdown#top",
  ])("lets the browser navigate to server-only path %s", (href, { onTestFinished }) => {
    expect(clickHref(href, onTestFinished)).toBe(false);
  });

  it.for([
    "/nl/methodology",
    "/nl",
    "/nl/scan/example.com?tab=exports#top",
    "/nl/scan/example.com/snapshots/123e4567-e89b-42d3-a456-426614174000",
    "/en/../nl/methodology",
  ])(
    "lets the browser load the document of the other locale for %s",
    (href, { onTestFinished }) => {
      // Before the fix, the router showed the page of the other locale in the same document. The
      // URL then named one locale, and the document language and the title named the other.
      expect(clickHref(href, onTestFinished)).toBe(false);
    },
  );

  it("lets the browser load a path without a page, so the answer has the status 404", ({
    onTestFinished,
  }) => {
    expect(clickHref("/en/no-such-page", onTestFinished)).toBe(false);
  });

  it("lets the browser load the English document from a Dutch page", ({ onTestFinished }) => {
    expect(
      clickHref("/en/methodology/checkpoints/ia.llms-txt", onTestFinished, "/nl/scan/example.com"),
    ).toBe(false);
  });

  it("intercepts a Dutch page route from a Dutch page", ({ onTestFinished }) => {
    expect(
      clickHref("/nl/methodology/checkpoints/ia.llms-txt", onTestFinished, "/nl/scan/example.com"),
    ).toBe(true);
  });

  it.for(["/\\", "/\\[::1", "http://[::1", "/\\evil.example/en/about"])(
    "lets the browser handle href %s that is not a path of the site",
    (href, { onTestFinished }) => {
      // Before the fix, `new URL` threw in the click handler, or the router took a path of
      // another host.
      expect(clickHref(href, onTestFinished)).toBe(false);
    },
  );

  it.for(["/en/x/../reports/token-123", "/en/x/../feed.xml"])(
    "lets the browser load server-only path %s after its dot segments",
    (href, { onTestFinished }) => {
      expect(clickHref(href, onTestFinished)).toBe(false);
    },
  );

  it.for(["/scan/example.com", "/about", "/", "/de/about", "/unsubscribe/token-123"])(
    "lets the Worker answer path %s without a locale",
    (href, { onTestFinished }) => {
      // Each page route of the router is below a locale. Before the fix, the router showed its
      // 404 page for such a path, and the Worker could not redirect it.
      expect(clickHref(href, onTestFinished)).toBe(false);
    },
  );

  it.for([
    "/en/scan/example.com",
    "/en/methodology",
    "/en",
    "/nl/../en/about",
    "/en/compare/example.com",
    "/en/scan/example.com?tab=exports",
    "/en/scan/example.com/snapshots/123e4567-e89b-42d3-a456-426614174000",
    "/en/scan/example.com#export=prompt",
    "/en/audits",
    "/en/audits/0b0c1f4e-7f9a-4c55-9a39-4f1f7c3c2d10",
  ])("intercepts client page route %s", (href, { onTestFinished }) => {
    expect(clickHref(href, onTestFinished)).toBe(true);
  });
});
