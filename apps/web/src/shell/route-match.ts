/**
 * Matches a request pathname against the TanStack Router route table for the shell pipeline.
 */
import type { RouteInfo } from "./pipeline.ts";

type RouteMatcher = {
  readonly getMatchedRoutes: (
    pathname: string,
  ) => readonly [
    unknown,
    Readonly<Record<string, unknown>>,
    { readonly id: string; readonly options: object } | undefined,
  ];
};

const noRoute: RouteInfo = { kind: "none", methods: new Set() };

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

/** The methods of the server handlers of a route. */
const handlerMethods = (options: object): ReadonlyArray<string> => {
  const handlers = field(field(options, "server"), "handlers");
  return typeof handlers === "object" && handlers !== null ? Object.keys(handlers) : [];
};

/** The methods of a route: a page answers GET and HEAD, a server route its handlers. */
const routeMethods = (options: object): ReadonlySet<string> => {
  const methods = [
    ...(field(options, "component") === undefined ? [] : ["GET"]),
    ...handlerMethods(options),
  ];
  return new Set(methods.includes("GET") ? [...methods, "HEAD"] : methods);
};

/**
 * Classifies a pathname using the router's route table.
 */
export const matchRoute = (router: RouteMatcher, pathname: string): RouteInfo => {
  const [, rawParams, foundRoute] = router.getMatchedRoutes(pathname);
  // The layout route alone is not a page: an unknown path below `/:locale` matches only it.
  // A fuzzy match with unmatched trailing segments (`rawParams["**"]`) is also a 404.
  if (foundRoute === undefined || foundRoute.id === "/$locale" || Boolean(rawParams["**"])) {
    return noRoute;
  }
  return {
    kind: foundRoute.id.startsWith("/$locale") ? "locale" : "plain",
    methods: routeMethods(foundRoute.options),
  };
};
