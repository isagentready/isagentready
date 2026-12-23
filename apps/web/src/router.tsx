import { getLocale } from "@isagentready/i18n";
import { createRouter, useRouter } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";
import { createElement, type ReactElement } from "react";
import { routeTree } from "./routeTree.gen.ts";
import { defaultShellConfig, type ShellConfig } from "./shell/context.ts";
import { ServerErrorPage } from "./shell/error-pages.tsx";
import { afterHydration, routerHistoryOption } from "./shell/hydration-history.ts";
import { pageStart } from "./shell/page-start.ts";
import { routerUrlOptions } from "./shell/router-url-options.ts";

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
    ...routerUrlOptions,
    // In the browser, the history keeps the loaded location until the page has hydrated. A Back
    // or Forward during the hydration then becomes a client navigation. The option also keeps a
    // scroll of the visitor from before the hydration.
    ...routerHistoryOption(),
    context: { shell },
    ...(nonce === undefined ? {} : { ssr: { nonce } }),
    // The browser receives the shell config with the dehydrated state of the server.
    dehydrate: () => ({ shell }),
    hydrate: (dehydrated: { readonly shell: ShellConfig }) => {
      router.update({ ...router.options, context: { shell: dehydrated.shell } });
    },
  });
  // A navigation during the hydration starts after the hydration, from the location of that time.
  const { navigate } = router;
  const startPage = pageStart(router);
  router.navigate = (options) => afterHydration(() => startPage(options, () => navigate(options)));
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
