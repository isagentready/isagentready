import { getLocale } from "@isagentready/i18n";
import {
  createRouter,
  parseSearchWith,
  stringifySearchWith,
  useRouter,
} from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";
import { createElement, type ReactElement } from "react";
import { routeTree } from "./routeTree.gen.ts";
import { defaultShellConfig, type ShellConfig } from "./shell/context.ts";
import { ServerErrorPage } from "./shell/error-pages.tsx";
import { platformUrlRewrite } from "./shell/url-rewrite.ts";

/** The context that the Worker passes to the request handler. `server.ts` sets it. */
export type RequestContext = { readonly shell: ShellConfig; readonly nonce: string };

const DefaultServerError = (): ReactElement => {
  const router = useRouter();
  return createElement(ServerErrorPage, {
    locale: getLocale(),
    shell: router.options.context.shell,
  });
};

const makeRouter = (shell: ShellConfig, nonce: string | undefined) => {
  const router = createRouter({
    routeTree,
    defaultErrorComponent: DefaultServerError,
    scrollRestoration: true,
    // Phoenix serves `/en` and `/en/` without a redirect. The router keeps the path as it is.
    trailingSlash: "preserve",
    // A query value is a plain string, as in Phoenix. The default JSON encoding would turn
    // `?page=1` into `?page=%221%22` and redirect to it.
    parseSearch: parseSearchWith((value) => value),
    stringifySearch: stringifySearchWith((value) => String(value)),
    // The hrefs of the router use the URL encoding of workerd (`shell/url-rewrite.ts`).
    rewrite: platformUrlRewrite,
    context: { shell },
    ...(nonce === undefined ? {} : { ssr: { nonce } }),
    // The browser receives the shell config with the dehydrated state of the server.
    dehydrate: () => ({ shell }),
    hydrate: (dehydrated: { readonly shell: ShellConfig }) => {
      router.update({ ...router.options, context: { shell: dehydrated.shell } });
    },
  });
  return router;
};

export type AppRouter = ReturnType<typeof makeRouter>;

/** A router without request state. The Worker uses it to match a path before the request starts. */
export const matchingRouter = (): AppRouter => makeRouter(defaultShellConfig, undefined);

/** On the server, the router gets the shell config and the CSP nonce of the request. */
export const getRouter = (): AppRouter => {
  const request = getGlobalStartContext();
  return makeRouter(request?.shell ?? defaultShellConfig, request?.nonce);
};

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter;
  }
}

declare module "@tanstack/react-start" {
  interface Register {
    server: { requestContext: RequestContext };
  }
}
