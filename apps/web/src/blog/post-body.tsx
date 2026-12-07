/**
 * The body of a blog post. Each MDX file is its own chunk. The route loader loads the chunk
 * first and keeps its component, so the server renders the complete article in the first HTML,
 * not in a streamed template that needs JavaScript. In the browser, a post without a loaded
 * chunk hydrates through `lazy`: React keeps the server HTML until the chunk is there.
 */
import { createElement, lazy, Suspense, type ComponentType, type ReactElement } from "react";
import { blogComponents } from "./mdx-components.tsx";

type MdxProps = {
  readonly components?: Readonly<Record<string, ComponentType<never>>> | undefined;
};
type MdxModule = { readonly default: ComponentType<MdxProps> };

const bodies = import.meta.glob<MdxModule>("../../content/blog/*/*.mdx");

const bodyPath = (locale: string, slug: string): string =>
  `../../content/blog/${locale}/${slug}.mdx`;

/** One lazy component for each post. `lazy` loads the chunk on the first render only. */
const lazyBodies: ReadonlyMap<string, ComponentType<MdxProps>> = new Map(
  Object.entries(bodies).map(([path, load]) => [path, lazy(load)]),
);

/** The components of the loaded chunks, so a render after the loader needs no suspense. */
const loadedBodies = new Map<string, ComponentType<MdxProps>>();

/** Loads the chunk of a post. A route loader awaits it before the render. */
export const preloadPostBody = async (locale: string, slug: string): Promise<boolean> => {
  const path = bodyPath(locale, slug);
  const load = bodies[path];
  return load === undefined
    ? false
    : load().then((module) => {
        loadedBodies.set(path, module.default);
        return true;
      });
};

export const PostBody = ({
  locale,
  slug,
  checkpointCount,
}: {
  readonly locale: string;
  readonly slug: string;
  readonly checkpointCount: number;
}): ReactElement | null => {
  // Both components are module values, so their identity stays the same between renders.
  const path = bodyPath(locale, slug);
  const body = loadedBodies.get(path) ?? lazyBodies.get(path);
  return body === undefined ? null : (
    <Suspense fallback={null}>
      {createElement(body, { components: blogComponents(checkpointCount) })}
    </Suspense>
  );
};
