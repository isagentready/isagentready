# Web pages

Status: phase 7 of the migration plan. Date: 2026-12-02.

This guide tells a page unit how to build a page on the web shell in `apps/web`. [Web routes](../architecture/web-routes.md) lists each route, its owner and its file.

## Parts of the shell

| Module | Content |
| --- | --- |
| `src/server.ts` | The Worker entry. It sends each request through the pipeline. |
| `src/shell/pipeline.ts` | Host redirects, `/health`, the root redirect, the locale and legacy redirects, the forward to the API Worker, and the response headers (CSP with a nonce, HSTS, `Link`, `Cache-Control`). |
| `src/routes/__root.tsx` | The document: `<html lang>`, the static head, the theme script, the skip link, the 404 and 500 pages. |
| `src/routes/$locale/route.tsx` | The layout of each page: the navigation, the WebMCP tools, `<main id="main-content">` and the flash notices. |
| `src/shell/navigation-loading.tsx` | The loading sign on the navigation island. It shows when a client navigation takes longer than 300 ms. |
| `src/shell/head.ts` | `pageHead`: the head of a page from its data. |
| `src/shell/page-layout.tsx` | `PageFooter`: the footer that each page renders at its end, as each Phoenix page does. |
| `src/shell/page-start.ts` | The scroll position at the start of a page. A link to the open page goes to the start of that page. A link to another page goes to the top when that page does not have the fragment. The router handles each other case. |
| `src/shell/page-nav.ts` | `PageNav`: the breadcrumb, the scan headline and the WebMCP tool set of a page. |
| `src/server/api-client.ts` | The typed client of the API Worker. |
| `src/server/*` | Server-only modules: the methodology data, the feed, the sitemap, the Markdown representations. Only these modules import `packages/scanner`. |
| `src/slots/*` | Typed placeholders that other units fill: the home statistics and top rankings, the scan form, the checkpoint fail rate and the sitemap providers. |
| `src/pages/*` | Page sections and copy that more than one route uses. |
| `content/blog/<locale>/*.mdx` | The blog posts. `scripts/convert-blog.exs` writes them. |

## Add or fill a route

1. Find the route in [the route table](../architecture/web-routes.md). The stub file exists. Replace its body. Keep the route id and the file name, because the URL must not change.
2. A new route that Phoenix does not have needs a decision of the owner of the migration plan. Add a row to the route table in the same change.
3. The route tree file `src/routeTree.gen.ts` is generated. The TanStack Start plugin writes it in `alchemy dev` and in the build. Commit the new version with the route.

A page component reads the context of the layout with `Route.useRouteContext()`. The context has `locale` (`"en"` or `"nl"`) and `shell` (the site key, the analytics configuration and the contact e-mail address). `shellSite(context.shell)` gives the site configuration.

```tsx
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { m } from "@isagentready/i18n";
import { pageHead, breadcrumbList } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl } from "../../shell/site.ts";
import { shellSite } from "../../shell/context.ts";

const Page = (): ReactElement => {
  const context = Route.useRouteContext();
  return (
    <>
      <section>{/* Content with the design system components */}</section>
      <PageFooter context={context} />
    </>
  );
};

export const Route = createFileRoute("/$locale/rankings/")({
  head: ({ match }) => {
    const site = shellSite(match.context.shell);
    const url = localeUrl(site, match.context.locale, "/rankings");
    return pageHead(match, {
      pageTitle: m.default_rankings_5b47265c(),
      seo: {
        title: m.default_rankings_5b47265c(),
        url,
        jsonLd: [breadcrumbList([[m.default_home_5f47dfe0(), localeUrl(site, match.context.locale, "/")]])],
      },
    });
  },
  component: Page,
});
```

## Set the head

Each page route calls `pageHead(match, { pageTitle, seo })` from its `head` option. The function is a port of the head of `root.html.heex` and of `IsagentreadyWeb.SEO.put_seo/2`:

| Input | Phoenix | Result |
| --- | --- | --- |
| `pageTitle` | `:page_title` | `<title>`: the title, then ` · ` and the site tagline. Without a title: the site name and the tagline. |
| `seo.title` | `seo.title` | `og:title` and `twitter:title`: the title, then ` · ` and the site name |
| `seo.description` | `seo.description` | `description`, `og:description`, `twitter:description` |
| `seo.url` | `seo.url` | `canonical` and `og:url`. The default is the base URL of the site. |
| `seo.ogImage`, `seo.ogType`, `seo.robots` | the same keys | The Open Graph image and type, and the robots value |
| `seo.jsonLd` | `seo.json_ld` | Nodes after the site graph (author, organization, website, application) |

The hreflang alternates use the path of the request, so a page does not give them. The root route adds the static tags: the character set, the viewport, the theme color, the icons, the manifest and the stylesheet.

A page that has loader data reads it in `head` from `loaderData`.

## Load data

A page loads data on the server, so the HTML is complete without JavaScript.

1. Add a method to `ApiClient` in `src/server/api-client.ts` for the endpoint. The method returns `ApiResult<A>`: `{ ok: true, data }` or `{ ok: false, error }`. Decode the body with a type guard. Do not use `as`.
2. Write a server function in the route file or next to it. The server function calls `createApiClient(workerEnv().API)`. The server function runs on the server for the first request and through a fetch for a client navigation.
3. Call the server function from the `loader` of the route. Read the data in the component with `Route.useLoaderData()`.

```ts
const loadHealth = createServerFn({ method: "GET" }).handler(async () =>
  createApiClient(workerEnv().API).health(),
);

export const Route = createFileRoute("/$locale/example")({
  loader: () => loadHealth(),
  component: Page,
});
```

`src/routes/health/detailed.ts` is a working example: it calls the API Worker through the binding and answers 200 or 503.

Rules:

- The browser bundle contains no Effect runtime and no schema. Route files, components and `src/shell` must not import `effect`. Server-only modules under `src/server` may use Effect when the API contract moves to a package. A shared module that the browser also loads, for example `apps/api/src/scans/target.ts`, can import the small data modules (`effect/Option`, `effect/String`, `effect/Array`), and only modules that do the same. `apps/web/scripts/build-check.ts` fails when a browser file contains a schema module or `effect/Effect`. The check does not read the bundle of a browser worker. The site has none.
- `workerEnv()` reads the bindings. Call it inside a handler, never at the top level of a module.
- A loader that streams can return a promise in its data. Render it with `<Await>` and a `Suspense` fallback that keeps the height of the content, so the page does not shift.

## Errors and not-found

The lint bans `throw`. A loader returns the control value of the router:

- `return notFound()` gives the 404 page with the status 404.
- `return redirect({ href, statusCode: 301 })` gives a redirect.

An error that escapes a loader renders the 500 page of the root route.

A page that has no data for its parameters (for example an unknown blog slug) must give a real 404, not a page with the status 200. Agents cannot tell a soft 404 from a page.

## Translate

All copy comes from `@isagentready/i18n`. Import `m` and call the message function. The message uses the locale of the request on the server and the locale of the path in the browser. [Translations](i18n.md) describes the identifiers. To find the identifier of a Gettext message, search `packages/i18n/catalog/default.json` for the `msgid`.

Copy that Phoenix writes inline per locale (not in Gettext) stays as a table per locale in the module that uses it, as `packages/ui/src/monitoring/copy.ts` does. Large copy, such as the privacy statement, comes from the Elixir module through `scripts/export-page-copy.exs`, so both applications show the same text.

## Slots

A slot is a file in `src/slots` with a typed placeholder. The shell renders the placeholder, and the owner replaces its body. The owner does not change a shell file.

| Slot | Owner | Placeholder |
| --- | --- | --- |
| `home-rankings.tsx` | rankings and compare | Built. The server renders the home statistics and the top rankings; the skeletons show only during a client navigation. See [rankings and compare pages](../architecture/rankings-pages.md#home-page). |
| `scan-entry.tsx` | scan page | The scan form posts `scan[url]` to `/:locale/scan`, or navigates to `/:locale/scan/<domain>` with JavaScript |
| `checkpoint-aggregate.tsx` | rankings and compare | No benchmark fail rate |
| `sitemap-providers.ts` | scan page, rankings and compare, tools | No scanned domains. The industry slugs and the tool paths have the values of Phoenix. |

## Query strings

A query value is a plain string, as in Phoenix. The router does not encode it as JSON. `validateSearch` receives strings: parse a number yourself.

## Navigation state

A route returns `{ nav }` from `beforeLoad` to set the navigation state of the layout:

```ts
beforeLoad: () => ({ nav: { webMcp: "scan", scanStatus: "complete", scanScore: 82, scanGrade: "A" } }),
```

The layout reads the `nav` of the deepest route. The scan domain of the breadcrumb comes from the path.

## Navigation blockers

The web app has no navigation blocker (`useBlocker`, `Block` or `history.block`): before you add one, read [issue 282](https://github.com/isagentready/isagentready/issues/282), because a Back, a Forward or a push during an open blocker question can then reload the page or show the wrong entry.

## Forms

A form works without JavaScript. Give it a real `action` and `method`, and handle the post in a server route (`server.handlers.POST`) of the same file. The stub of a post route answers 501 with a problem document until the owner builds it.

## Tests

- Unit tests live in `apps/web/test` and run in `pnpm test`. They use local fixtures only. They do not start Phoenix or the network.
- A test of a page renders the route component with `renderToString` and checks the HTML.
- The stack lane (`pnpm test:stack`) starts the complete stack in local `workerd` and checks the real responses.
- `apps/web/scripts/compare-phoenix.ts` compares a route with the Phoenix reference. It needs both servers, so it is not part of a test lane.

## Static files

`apps/web/public` holds copies of files in `priv/static`. `apps/web/scripts/static-files.ts` lists them, and `apps/web/scripts/sync-static.ts` copies them. A test compares each copy with its source and checks that Git does not ignore a copy. The root `.gitignore` ignores `*.png`, so a new PNG in `apps/web/public` needs an exception there.

The copies stay in the repository because `priv/static` goes away at the cutover. A Vite public directory on `priv/static` would also publish the Phoenix build output in `priv/static/assets`.

## Before a pull request

A file that Git ignores exists only in your checkout. Your tests can pass with it, and every other checkout fails. Run the last checks in a clean checkout of the pushed head:

```bash
git push
dir=$(mktemp -d)
git worktree add --detach "$dir" HEAD
cd "$dir"
pnpm install
pnpm check
pnpm test
pnpm test:stack
node apps/web/scripts/build-check.ts
cd -
git worktree remove --force "$dir"
```

`build-check.ts` runs the production build without a deploy. It fails when a file of `static-files.ts` is not in the client output. Read the build output for other new assets. Then read `git status --short --ignored` in your own checkout and make sure that no ignored file is an input of a page.

## Lessons from the first feature pages

The tool pages (`/:locale/tools`) were the first pages after the shell. These points were not in this guide, and the next page units need them.

### A form post that renders the page

- A route with a `component` and `server.handlers.POST` runs the handler as a middleware. The handler gets `next`. Call `next({ context: { ... } })` to render the page. The loader of the route then finds the value in `serverContext`. Read it with a type guard: `"serverContext" in options`. See `apps/web/src/pages/tools/route-data.ts` and `apps/web/src/routes/$locale/tools/robots-txt-tester.tsx`.
- Type the handler inline in the route file (`POST: async ({ request, params, next }) => next(...)`). A handler that a helper module types gets a type error from `RouteMethodHandlerFn`.
- Read the body with a limit (`readToolForm` in `apps/web/src/server/tools.ts`). `request.formData()` reads a body of any size.
- Refuse a post whose `Origin` names another host. The Worker has no CSRF token. A page of another site can otherwise make a visitor spend a quota.
- With JavaScript, a `createServerFn` handler can call the same server code. Then the page shows the result without a reload. Keep one function for both paths (`serveTool`), so both give the same result.

### Server code and the browser bundle

- A route file can import a server module that uses Effect when the import is used only in `server.handlers` or in a `createServerFn` handler. The build removes it from the client bundle. Check it: `pnpm exec vp build` in `apps/web` fails in the server build on `cloudflare:workers`, but it writes `dist/client` first. Search the client assets for Effect names (for example `TaggedError`, `FiberImpl`).
- A module that imports `src/server/env.ts` (`cloudflare:workers`) cannot load in a unit test. Keep the pure server code (parsing, decoding, mapping) in one module and the code that reads the bindings in another (`server/tools.ts` and `server/tool-post.ts`).
- A server function runs at `/_serverFn/...`, so the locale of the path is not the locale of the page. Send the locale in the data and pass it to a message: `m.some_message({}, { locale })`.
- The design system fields are uncontrolled (`defaultValue`). To show new values after a result, give the form a new `key`.
- The lint refuses `setState` in an effect. React to a result in the callback that receives it (`useToolRun` takes `onView`).

### Copy

- Text that Phoenix did not have goes to the `web` domain of `packages/i18n` (`catalog/web.json`, edited by hand). See [Translations](i18n.md).
- `oxfmt` writes a `\uXXXX` escape in a string or a regular expression as the literal character, and the lint refuses control characters in a regular expression. Test code points with a function (`apps/web/src/pages/tools/display.ts`).

### Text from a site

- React renders a value as text, so markup stays text. A value can still mislead: replace control characters and direction overrides, cut long values and bound lists (`displayText`, `boundedList`). Test each result view with a hostile fixture and check the parsed HTML (`apps/web/test/tools.test.tsx`).

### Sessions

- The shell has no session. The tools set the cookie `iar_session` (a UUID, `HttpOnly`, `SameSite=Lax`) on the first post with `setResponseHeader`, and send it to the API as `x-tool-session-token`. The scan page needs a session for the scan quota per session. Reuse `sessionFromCookie` and `sessionCookieHeader` of `apps/web/src/server/tools.ts`, or move them to `src/shell` when a second unit needs them.

### Comparison with Phoenix

- `compare-phoenix.ts --only=<path part>` compares a subset of the routes.
- A result state needs an interaction. `compare-tool-results.ts` drives both servers in Chromium with the same steps and compares the text of `<main>` and a screenshot. The Phoenix fetcher refuses the fixture hosts (they resolve to 127.0.0.1), so compare the paste modes and invalid input, and test the fetch results in the stack lane.
- The Phoenix container of another unit can stop during a run. Check `docker ps`, or start your own reference.
- Run the gates in a clean checkout of the pushed head (`git worktree add` into a temporary folder, `pnpm install`, then each gate), and check `git status --short --ignored` for files that exist only in your worktree.
