import type { LocationRewrite } from "@tanstack/react-router";

/**
 * A rewrite that changes no URL. With a rewrite, the router writes each href with the URL parser
 * of the platform. On the server, it compares the request location with the href that it builds,
 * and redirects when the two differ. workerd writes `^` in a path as `%5E`. Without a rewrite,
 * the router wrote a raw `^`, so the server redirected a path with `^` to itself without end.
 */
export const platformUrlRewrite: LocationRewrite = {
  input: ({ url }) => url,
  output: ({ url }) => url,
};
