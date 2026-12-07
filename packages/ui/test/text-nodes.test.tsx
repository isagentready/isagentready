// @vitest-environment happy-dom
/**
 * React renders each JSX expression of a text as its own text node. Chrome shapes each text node
 * on its own, so the glyphs of `{"©"} {year}` paint a little differently from the one text node of
 * Phoenix. A component joins the parts of a text in one string. This test renders each story in
 * the browser way and finds the elements with two adjacent text nodes.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vite-plus/test";

const storyModules = import.meta.glob<Readonly<Record<string, unknown>>>(
  "../stories/**/*.stories.tsx",
  { eager: true },
);

const isStory = (value: unknown): value is { readonly render: () => React.ReactElement } =>
  typeof value === "object" &&
  value !== null &&
  "render" in value &&
  typeof value.render === "function";

/** The elements with two adjacent text nodes, as `tag: "text" + "text"`. */
const splitTexts = (root: Element): ReadonlyArray<string> =>
  [...root.querySelectorAll("*")]
    .filter((element) =>
      [...element.childNodes].some(
        (node, index, nodes) =>
          node.nodeType === Node.TEXT_NODE && nodes[index + 1]?.nodeType === Node.TEXT_NODE,
      ),
    )
    .map(
      (element) =>
        `${element.tagName.toLowerCase()}: ${[...element.childNodes]
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => JSON.stringify(node.nodeValue))
          .join(" + ")}`,
    );

// Happy-dom has no font loading. The navigation measures again after the fonts load.
if (!("fonts" in document)) {
  Object.defineProperty(document, "fonts", { value: { ready: Promise.resolve() } });
}

// The React test environment flag of `act`.
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

describe.each(Object.entries(storyModules))("%s", (_path, module) => {
  it("renders each text as one text node", () => {
    for (const story of Object.values(module).filter(isStory)) {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      act(() => root.render(story.render()));
      expect(splitTexts(container)).toEqual([]);
      act(() => root.unmount());
      container.remove();
    }
  });
});
