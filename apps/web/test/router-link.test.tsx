// @vitest-environment happy-dom
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { renderRouterLink } from "../src/shell/router-link.tsx";

const router = createRouter({
  routeTree: createRootRoute(),
  history: createMemoryHistory({ initialEntries: ["/en/scan/example.com"] }),
});

const clickHref = (href: string, onTestFinished: (fn: () => void) => void): boolean => {
  // An earlier click navigates the shared router. Each click starts on the English scan page.
  router.history.replace("/en/scan/example.com");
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
  ])(
    "lets the browser load the document of the other locale for %s",
    (href, { onTestFinished }) => {
      // Before the fix, the router showed the page of the other locale in the same document. The
      // URL then named one locale, and the document language and the title named the other.
      expect(clickHref(href, onTestFinished)).toBe(false);
    },
  );

  it.for([
    "/en/scan/example.com",
    "/en/methodology",
    "/en",
    "/scan/example.com",
    "/en/compare/example.com",
    "/en/scan/example.com?tab=exports",
    "/en/scan/example.com/snapshots/123e4567-e89b-42d3-a456-426614174000",
    "/en/scan/example.com#export=prompt",
  ])("intercepts client page route %s", (href, { onTestFinished }) => {
    expect(clickHref(href, onTestFinished)).toBe(true);
  });
});
